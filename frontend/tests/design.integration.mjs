import { readFile, mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";
import { createServer } from "vite";

const { VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: key, TRACKER_TEST_SERVICE_KEY: serviceKey } = process.env;
assert.ok(url && key && serviceKey, "Set the local Supabase URL, publishable key and test service key");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname), "Use a disposable local Supabase project");

const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, serviceKey, options);
const run = randomUUID().slice(0, 8);
const password = `Test-${run}!23`;
const cleanup = [];
let server;
let browser;

function ok({ data, error }) {
  assert.ifError(error);
  return data;
}

async function account(name, superadmin = false) {
  const username = `${name} ${run}`;
  const email = `${name}-${run}@example.com`.toLowerCase();
  const { user } = ok(await admin.auth.admin.createUser({
    email, password, email_confirm: true, user_metadata: { username },
  }));
  cleanup.push(() => admin.auth.admin.deleteUser(user.id));
  if (superadmin) ok(await admin.from("profiles").update({ is_admin: true }).eq("id", user.id));
  const login = createClient(url, key, options);
  const { session } = ok(await login.auth.signInWithPassword({ email, password }));
  return { user, email, username, session, login };
}

async function scope(account, campaignId) {
  const client = createClient(url, key, { ...options, global: { headers: { "x-campaign-id": campaignId } } });
  ok(await client.auth.setSession(account.session));
  return client;
}

async function insert(client, table, row) {
  return ok(await client.from(table).insert(row).select().single());
}

const action = (client, name, payload) => client.rpc("campaign_rework", { action: name, payload });
const movement = (client, row, request_id = randomUUID()) => action(client, "treasury", {
  request_id, movements: Array.isArray(row) ? row : [row],
});

try {
  const dm = await account("Director", true);
  const player = await account("Player");
  const slug = `visual-${run}`;
  const campaignId = ok(await dm.login.rpc("manage_campaign", { action: "create", payload: { name: slug } }));
  cleanup.push(() => admin.from("campaigns").delete().eq("id",campaignId));
  const director = await scope(dm, campaignId);
  const member = await scope(player, campaignId);
  for (const actor of [player]) {
    ok(await director.rpc("manage_campaign", { action: "invite", payload: { username: actor.username } }));
    for (const pageKey of ["tracker", "characters", "organizations"]) {
      ok(await director.rpc("manage_campaign", {
        action: "permission", payload: { userId: actor.user.id, pageKey, permission_level: "edit" },
      }));
    }
  }

  ok(await director.from("campaigns").update({ name: "Valle de las Brumas", description: "Crónicas de la frontera y del mar de las Brumas." }).eq("id", campaignId));
  const org = await insert(director,"organizations",{name:"Custodios de Nácar",description:"Una orden que protege los puertos y mantiene encendidos los faros de la costa."});
  await insert(director,"organizations",{name:"Liga del Valle",description:"Navegantes y mercaderes de los caminos del río Ceniza."});
  await insert(director,"organizations",{name:"Vigías del Bosque",description:"Exploradores que patrullan el paso septentrional."});
  const character = await insert(member,"characters",{name:"Niebla",level:5,race:"Elfa",character_class:"Exploradora",notes:"Busca un paso seguro hacia los puestos de la sierra."});
  await insert(director,"allies",{name:"Mara de Nácar",role:"Capitana",location:"Puerto de Nácar",organization_id:org.id,notes:"Custodia el registro de navíos."});
  await insert(director,"allies",{name:"Arven",role:"Cartógrafo",location:"Torre del Alba",notes:"Ha recorrido los caminos del valle."});
  await insert(director,"allies",{name:"Selka",role:"Guía",location:"Bosque del Norte"});
  await insert(director,"creatures",{name:"Grifo",creature_type:"Monstruosidad",challenge_rating:"2",armor_class:12,hit_points:"59",speed:"30 pies, vuelo 80 pies",abilities:"Vista aguda. Depredador aéreo de las crestas de la sierra."});
  await insert(director,"creatures",{name:"Lobo de la niebla",creature_type:"Bestia",challenge_rating:"1/4",armor_class:13,hit_points:"11",speed:"40 pies",abilities:"Caza junto a su manada al caer la tarde."});
  const map = await insert(director,"maps",{name:"Valle de las Brumas",description:"De la sierra del Viento a la costa de Nácar."});
  const path = `maps/${map.id}/${randomUUID()}.png`;
  const mapBytes = await readFile(process.env.TRACKER_VISUAL_MAP ?? new URL("../public/d20.png", import.meta.url));
  ok(await director.storage.from("campaign-files").upload(path,new Blob([mapBytes],{type:"image/png"})));
  cleanup.push(() => admin.storage.from("campaign-files").remove([path]));
  ok(await director.from("maps").update({file_path:path,is_active:true}).eq("id",map.id));
  for (const [title, longitude, latitude, poi_type] of [
    ["Puerto de Nácar",64.2,65.1,"city"],["Torre del Alba",42.9,45,"landmark"],["Cruce del Fresno",18.6,54.3,"location"],
    ["Paso del Viento",67,26,"landmark"],["Ruinas de la Ribera",48,57,"dungeon"],
  ]) {
    await insert(director,"points_of_interest",{map_id:map.id,title,longitude,latitude,poi_type,description:`Punto de referencia de la expedición en ${title}.`});
  }
  const group = ok(await director.rpc("create_inventory_group",{group_name:"Compañía del Faro"}));
  for (const [name,category,quantity] of [["Cuerda de cáñamo","equipment",3],["Poción curativa","consumables",4],["Brújula de latón","equipment",1],["Sello de Nácar","other",1]]) {
    ok(await movement(director,{operation:"deposit",group_id:group,name,quantity,details:{category,rarity:"common",weight:0,value_gp:1,description:"",quest_item:false,unidentified:false}}));
  }
  for (const [denomination,quantity] of [["gp",48],["sp",15],["cp",27]]) {
    ok(await movement(director,{operation:"deposit",group_id:group,denomination,quantity,name:denomination}));
  }
  const chapter = await insert(director,"chronicle_chapters",{title:"Caminos del Valle"});
  ok(await action(director,"save_session",{
    title:"La luz del faro",played_on:"2026-11-26",chapter_id:chapter.id,summary:"<p>La compañía salió al amanecer siguiendo el río Ceniza. Al cruzar la torre del Alba encontró un registro que explicaba por qué el faro llevaba tres noches apagado.</p><p>Los Custodios de Nácar ofrecieron escolta hasta el puerto. A cambio, pidieron que lleváramos una carta sellada a su capitana.</p>",rewards:"48 monedas de oro",decisions:"Seguir la ruta de la costa",consequences:"El puerto conoce el regreso de la compañía",notes:"La carta contiene un mapa antiguo.",attendance:[character.id],links:[{organization_id:org.id}],
  }));
  const session = ok(await director.from("chronicle_sessions").select("id").single());
  ok(await action(director,"publish",{session_id:session.id}));
  await insert(director,"chronicle_quests",{title:"Encender el faro",description:"Recuperar el aceite y llevarlo a la torre antes de anochecer.",session_id:session.id});
  await insert(director,"diary_entries",{title:"Camino a Nácar",content:"Hemos alcanzado la desembocadura del río y acampamos junto al puente.",session_id:session.id});

  const own = await insert(director,"characters",{name:"Elara",level:5,race:"Elfa",character_class:"Exploradora"});
  const items = ok(await director.from("inventory_group_contributions").select("id,name,quantity,artwork_path").eq("group_id",group));
  const potion = items.find(({name})=> name==="Poción curativa");
  const asset = `${campaignId}/${potion.id}/${randomUUID()}.png`;
  const picture = await readFile(process.env.TRACKER_VISUAL_ITEM ?? new URL("../public/d20.png", import.meta.url));
  ok(await director.storage.from("inventory-artwork").upload(asset,picture,{contentType:"image/png"}));
  cleanup.push(()=>admin.storage.from("inventory-artwork").remove([asset]));
  ok(await director.rpc("set_inventory_artwork",{item:potion.id,path:asset,previous_path:null}));
  ok(await movement(director,{operation:"to_character",group_id:group,character_id:own.id,item_id:potion.id,quantity:1}));
  ok(await movement(director,{operation:"to_character",group_id:group,character_id:own.id,denomination:"gp",quantity:3}));
  await insert(director,"character_inventory",{character_id:own.id,item_name:"Cuaderno de viaje",quantity:1});
  const shop = await insert(director,"campaign_shops",{name:"Mercado del Faro",available:true});
  await insert(director,"shop_products",{shop_id:shop.id,name:"Cuerda de cáñamo",price:3,stock:12,denomination:"gp"});
  ok(await member.from("inventory_group_members").insert({ group_id: group }));
  await insert(member,"character_inventory",{character_id:character.id,item_name:"Cuaderno del jugador",quantity:1});
  await insert(director,"campaign_documents",{title:"Carta de la capitana",kind:"letter",shared:true,body:"El paso norte estará abierto hasta la puesta del sol."});
  await insert(director,"harptos_events",{title:"Llegada al faro",kind:"event",world_day:42,notes:"Encontrarse con la capitana en el muelle."});
  await insert(director,"harptos_events",{title:"Fecha reservada",world_day:43,private:true});
  const encounter = ok(await director.from("encounters").insert({title:"Asalto al faro"}).select("id").single());
  await insert(director,"encounter_combatants",{encounter_id:encounter.id,name:"Centinela del faro",maximum_hp:22,hp:22,initiative:13});
  ok(await director.rpc("encounter_step",{target:encounter.id,action:"start",expected:0}));
  const secret = "Vigilia reservada del director";
  await insert(director,"campaign_rumors",{title:secret,body:"Identidad reservada",shared:false});
  for (const [title,status] of [["Luces en la ribera","unverified"],["Puente del norte","confirmed"],["Corsarios fantasma","refuted"]]) {
    const rumor = await insert(director,"campaign_rumors",{title,shared:true,origin:"Puerto de Nácar",
      body:"Una viajera llegó del puerto al amanecer. Dice que vio señales entre los árboles al otro lado del río. ".repeat(title === "Luces en la ribera" ? 6 : 1)});
    if (status !== "unverified") ok(await director.from("campaign_rumors").update({ status }).eq("id",rumor.id));
  }
  for (let index=1; index<=8; index++) {
    await insert(director,"allies",{ name:`Vigía de la costa ${index}`,location:"Puerto de Nácar",role:"Centinela" });
  }
  const hiddenNpc = await insert(director,"allies",{name:"Centinela oculto de prueba"});
  ok(await director.rpc("manage_visibility",{ entity_kind:"allies",target:String(hiddenNpc.id),visibility:"hidden" }));
  const invitation = ok(await director.rpc("manage_campaign_invitation",{action:"issue"}));

  const output = process.env.TRACKER_DESIGN_CAPTURE_DIR;
  server = await createServer({ server:{host:"127.0.0.1", port:5192,strictPort:true} });
  await server.listen();
  browser = await chromium.launch({ executablePath:process.env.TRACKER_TEST_CHROMIUM || undefined });
  const routes = [
    ["home","inicio",/.dashboard/], ["tracker","atlas",/.atlas-map/], ["calendar","calendario","Calendario de Harptos"],
    ["encounters","encuentros","Asalto al faro"], ["correspondence","correspondencia","Carta de la capitana"],
    ["investigation","rumores","Luces en la ribera"], ["chronicle","cronica","La luz del faro"],
    ["inventory","inventario-personal",/.personal-inventory/], ["resources","inventario-grupal",/.group-inventory/],
    ["merchants","tiendas","Mercado del Faro"], ["characters","personajes",/.character-roster/],
    ["bestiary","bestiario","Grifo"], ["organizations","organizaciones","Custodios de Nácar"], ["npcs","pnj","Mara de Nácar"],
    ["admin","administracion",/.campaign-settings-form/],
  ];
  const variants = [{ name:"despues",origin:"http://127.0.0.1:5192" }];
  if (process.env.TRACKER_DESIGN_BASELINE) variants.unshift({ name:"antes",origin:process.env.TRACKER_DESIGN_BASELINE });
  for (const variant of variants) {
    const before = variant.name === "antes";
    const prefix = output && `${output}/${variant.name}`;
    if (prefix) await mkdir(prefix,{recursive:true});
    const pageErrors = [];
    const audited = new Set();
    function campaignUrl(view) {
      const address = new URL(server.config.base,variant.origin);
      address.searchParams.set("campaign",slug);
      if (view !== "tracker") address.hash = `/${view}`;
      return address;
    }
    function observe(page) {
      page.on("pageerror",(error) => pageErrors.push(error.message));
      page.on("console",(message) => { if (message.type()==="error" && !message.text().includes("Failed to load resource") && !message.text().includes("net::ERR_")) pageErrors.push(message.text()); });
    }
    async function capture(page, name, save = true) {
      await page.evaluate(async () => {
        await document.fonts.ready;
        window.scrollTo(0,0);
      });
      if (!before) {
        const layout = await page.evaluate(() => {
          const campaign = document.querySelector(".header-campaign")?.getBoundingClientRect();
          const actions = document.querySelector(".header-actions")?.getBoundingClientRect();
          return {
            width: [document.documentElement.scrollWidth,innerWidth],
            headerOverlap: campaign && actions && campaign.left < actions.right - 1 && campaign.right > actions.left + 1
              && campaign.top < actions.bottom - 1 && campaign.bottom > actions.top + 1,
          };
        });
        assert.ok(layout.width[0] <= layout.width[1]+1,`${name}: horizontal overflow ${layout.width.join("/")}`);
        assert.ok(!layout.headerOverlap,`${name}: campaign picker overlaps the header actions`);
      }
      if (prefix && save) await page.screenshot({path:`${prefix}/${name}.jpg`,type:"jpeg",quality:75,fullPage:true,animations:"disabled"});
    }
    const guest = await browser.newPage({locale:"es-ES",viewport:{width:1440,height:925}});
    observe(guest);
    await guest.goto(campaignUrl("login").href);
    await guest.getByRole("heading",{name:"Iniciar sesión",exact:true}).waitFor();
    await capture(guest,"acceso");
    const inviteAddress = campaignUrl("register");
    inviteAddress.searchParams.set("invite",invitation);
    await guest.goto(inviteAddress.href);
    await guest.locator('input[type="email"]').waitFor();
    await capture(guest,"registro-invitacion");
    if (!before) {
      for (const width of [768,390]) {
        await guest.setViewportSize({width,height:844});
        await capture(guest,`registro-${width}`,width === 390);
        await guest.goto(campaignUrl("login").href);
        await guest.getByRole("heading",{name:"Iniciar sesión",exact:true}).waitFor();
        await capture(guest,`acceso-${width}`,width === 390);
        await guest.goto(inviteAddress.href);
      }
    }
    await guest.close();
    for (const [actor,account] of [["director",dm],["jugador",player]]) {
      if (before && actor === "jugador") continue;
      const page = await browser.newPage({locale:"es-ES",viewport:{width:1440,height:925}});
      observe(page);
      await page.goto(campaignUrl("login").href);
      await page.getByPlaceholder("Correo",{exact:false}).fill(account.email);
      await page.locator('input[type="password"]').fill(password);
      await page.locator('button[type="submit"]').click();
      await page.locator(".app-identity").getByText("Valle de las Brumas").waitFor();
      for (const width of before ? [1440] : [1440,768,390]) {
        await page.setViewportSize({width,height:width === 390 ? 844 : 925});
        for (const [view,name,ready] of routes) {
          await page.goto(campaignUrl(view).href);
          if (view === "admin" && actor === "jugador") {
            await page.locator('[data-page="tracker"]').waitFor();
            assert.equal(await page.locator(".campaign-settings-form").count(),0);
            continue;
          }
          if (view === "resources") await page.getByRole("button",{name:"Grupal",exact:true}).click();
          if (view === "merchants") await page.locator("select").filter({has:page.getByRole("option",{name:"Mercado del Faro"})}).selectOption(shop.id);
          if (view === "inventory") await page.getByRole("button",{name:"Personal",exact:true}).click();
          if (view === "admin" && !before) await page.getByRole("button",{name:"Campaña e invitaciones"}).click();
          if (ready instanceof RegExp) {
            const selector = ready.source.replace(/^\//,"");
            const target = view === "tracker" ? ".atlas-layout" : selector;
            await page.locator(target).first().waitFor();
          } else {
            await page.getByText(ready,{exact:true}).filter({visible:true}).first().waitFor();
          }
          audited.add(`${actor}/${width}/${view}`);
          if (actor === "jugador") {
            assert.ok(!(await page.locator("body").textContent()).includes(secret),`${view} leaked a hidden rumor`);
            assert.ok(!(await page.locator("body").textContent()).includes(hiddenNpc.name),`${view} leaked a hidden NPC`);
          }
          const captureName = actor === "director" && width === 1440 ? name : `${actor}-${width}-${name}`;
          await capture(page,captureName, width === 1440 && actor === "director" || width === 390 && actor === "jugador" && ["atlas","rumores","personajes"].includes(name)
            || width === 768 && actor === "director" && name === "rumores");
          if (width !== 1440 || actor !== "director") continue;
          if (view === "home") {
            const notices = page.locator('summary[aria-label="Novedades"]');
            await notices.click();
            await capture(page,"notificaciones");
            if (before) await notices.click();
            else {
              await page.keyboard.press("Escape");
              assert.equal(await notices.evaluate((element) => element.parentElement.open),false);
            }
          }
          if (view === "tracker") {
            await page.locator(".atlas-routes summary").click();
            await capture(page,"localizaciones-y-rutas");
          }
          if (view === "chronicle") {
            for (const [label,target] of [["Misiones","misiones"],["Entradas del diario","diario"],["Galería","galeria"]]) {
              await page.getByRole("button",{name:label,exact:true}).first().click();
              if (!before && target === "misiones") {
                const width = await page.locator(".quest-group .chronicle-panel").first().evaluate((card) =>
                  card.getBoundingClientRect().width / card.closest(".quest-group").getBoundingClientRect().width);
                assert.ok(width > .8,"mission cards must use the available status column");
              }
              await capture(page,target);
            }
            await page.getByRole("button",{name:"Sesiones",exact:true}).click();
            await page.getByRole("button",{name:"Nueva sesión",exact:true}).click();
            await capture(page,"modal-sesion");
          }
          if (view === "characters") {
            await page.locator(".character-roster-item").filter({hasText:"Elara"}).getByRole("button",{name:"Ver",exact:true}).click();
            await page.locator(".character-detail-layout").waitFor();
            await capture(page,"ficha-personaje");
            await page.getByRole("button",{name:"Editar ficha",exact:true}).click();
            await capture(page,"modal-personaje");
            await page.keyboard.press("Escape");
            await page.locator(".character-detail-layout > button").first().click();
          }
          if (view === "organizations") {
            await page.getByRole("button",{name:"Custodios de Nácar",exact:true}).click();
            await page.locator(".organization-members").waitFor();
            await capture(page,"ficha-organizacion");
          }
          if (view === "correspondence") {
            await page.getByRole("button",{name:"Carta de la capitana",exact:true}).click();
            await capture(page,"detalle-documento");
          }
          if (view === "investigation") {
            await page.getByRole("button",{name:"Tablero",exact:true}).click();
            await capture(page,"tablero");
            await page.getByRole("button",{name:"Rumores",exact:true}).click();
            if (!before) {
              const search = page.getByRole("searchbox",{name:"Buscar rumores"});
              await search.fill("texto que no coincide");
              await page.getByText("No hay rumores que coincidan con la búsqueda.").waitFor();
              await capture(page,"rumores-vacio");
              await search.fill("");
              await page.getByLabel("Estado",{exact:true}).selectOption("confirmed");
              assert.equal(await page.locator(".rumor-grid .entity-card").count(),1);
              await page.getByLabel("Estado",{exact:true}).selectOption("");
            }
            await page.getByRole("button",{name:"Anotar rumor",exact:true}).click();
            if (!before) {
              await page.getByRole("dialog",{name:"Anotar rumor"}).waitFor();
              await capture(page,"modal-rumor");
              await page.keyboard.press("Escape");
              assert.equal(await page.getByRole("button",{name:"Anotar rumor",exact:true}).evaluate((button) => button === document.activeElement),true);
            } else await capture(page,"modal-rumor");
          }
          if (view === "admin") {
            if (!before) await page.getByRole("button",{name:/gestión de usuarios/i}).click();
            await page.locator(".admin-directory").waitFor();
            await page.getByRole("button",{name:/actualiz.*usuarios/i}).click();
            await page.locator(".admin-directory tbody tr").first().waitFor();
            await capture(page,"usuarios-permisos");
          }
        }
      }
      if (actor === "jugador" && !before) {
        await page.setViewportSize({width:1440,height:925});
        const search = page.locator(".app-header").getByText("Buscar en la campaña", {exact:true}).first();
        await search.click();
        await page.locator(".app-header input[type=search]").fill(hiddenNpc.name);
        assert.equal(await page.locator(".header-results").getByText(hiddenNpc.name).count(),0);
        await capture(page,"busqueda-sin-secretos");
        await page.keyboard.press("Escape");

        for (const theme of ["dark","arcane"]) {
          ok(await director.from("campaigns").update({ theme }).eq("id",campaignId));
          await page.reload();
          await page.locator(`.app-shell[data-theme="${theme}"]`).waitFor();
          await page.goto(campaignUrl("investigation").href);
          await page.getByText("Luces en la ribera",{exact:true}).waitFor();
          await capture(page,`rumores-${theme}`);
        }

        let releaseRequest;
        const settled = new Promise((resolve) => { releaseRequest = resolve; });
        const rumorRequest = "**/rest/v1/campaign_rumors?*";
        await page.route(rumorRequest,async (route) => {
          await settled;
          await route.fulfill({status:503,json:{message:"Error de prueba de carga"}});
        });
        await page.reload({ waitUntil:"domcontentloaded" });
        try {
          await page.getByRole("status").filter({hasText:"Cargando investigación"}).waitFor();
          await capture(page,"rumores-cargando");
        } finally {
          releaseRequest();
        }
        await page.getByRole("alert").filter({hasText:"Error de prueba de carga"}).waitFor();
        await capture(page,"rumores-error");
        await page.unrouteAll({behavior:"wait"});
      }
      await page.close();
    }
    if (!before) assert.deepEqual(pageErrors,[]);
    console.log(`${variant.name}: ${audited.size} comprobaciones de ruta y resolución`);
  }
} finally {
  await browser?.close();
  await server?.close();
  for (const remove of cleanup.reverse()) await remove();
}
