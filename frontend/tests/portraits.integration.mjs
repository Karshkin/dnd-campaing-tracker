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

try {
  const dm = await account("Director", true);
  const player = await account("Jugador");
  const slug = `retratos-${run}`;
  const campaignId = ok(await dm.login.rpc("manage_campaign", { action:"create",payload:{name:slug} }));
  cleanup.push(() => admin.from("campaigns").delete().eq("id",campaignId));
  const director = await scope(dm,campaignId);
  ok(await director.from("campaigns").update({name:"Tiranía de los dragones"}).eq("id",campaignId));
  ok(await director.rpc("manage_campaign",{action:"invite",payload:{username:player.username}}));
  const organization = await insert(director,"organizations",{name:"Custodios de los caminos del norte y de las puertas de la ciudad"});
  const escobert = await insert(director,"allies",{name:"Escobert el Rojo",organization_id:organization.id,alignment:"allied",notes:"Vigila la entrada a la fortaleza."});
  await insert(director,"allies",{name:"Ethvarn",alignment:"neutral"});
  await insert(director,"allies",{name:"Fergus Deerborn",alignment:"foe"});
  const wide = await insert(director,"allies",{name:"Guardabosques del paso septentrional y vigía de la frontera",organization_id:organization.id});
  const failed = await insert(director,"allies",{name:"Retrato no disponible"});
  const character = await insert(director,"characters",{name:"Elara Miraluz",character_class:"Exploradora"});
  const creature = await insert(director,"creatures",{name:"Grifo de la costa",creature_type:"Bestia",challenge_rating:"2"});

  browser = await chromium.launch({executablePath:process.env.TRACKER_TEST_CHROMIUM || undefined});
  const canvasPage = await browser.newPage();
  const art = (await readFile(process.env.TRACKER_PORTRAIT_IMAGE ?? new URL("../public/d20.png",import.meta.url))).toString("base64");
  async function upload(table, record, width, height) {
    const data = await canvasPage.evaluate(async ({art,width,height}) => {
      const picture = new Image();
      picture.src = "data:image/png;base64," + art;
      await picture.decode();
      const canvas = document.createElement("canvas");
      canvas.width = width; canvas.height = height;
      const context = canvas.getContext("2d");
      context.fillStyle = "#594735";
      context.fillRect(0,0,width,height);
      context.drawImage(picture,0,0,width,height);
      return canvas.toDataURL().split(",")[1];
    },{art,width,height});
    const owner = table === "characters" ? `${dm.user.id}/` : "";
    const path = `${table}/${owner}${record.id}/${randomUUID()}.png`;
    ok(await director.storage.from("campaign-files").upload(path,Buffer.from(data,"base64"),{contentType:"image/png"}));
    cleanup.push(() => admin.storage.from("campaign-files").remove([path]));
    ok(await director.from(table).update({image_path:path}).eq("id",record.id).select("id").single());
  }
  await upload("allies",escobert,800,1440);
  await upload("allies",wide,1920,520);
  await upload("allies",failed,120,240);
  await upload("characters",character,620,960);
  await upload("organizations",organization,1100,430);
  await upload("creatures",creature,1040,730);
  await canvasPage.close();

  server = await createServer({server:{host:"127.0.0.1",port:5195,strictPort:true}});
  await server.listen();
  const output = process.env.TRACKER_PORTRAIT_CAPTURES;
  if (output) await mkdir(output,{recursive:true});
  for (const [variant,origin] of [
    ...(process.env.TRACKER_PORTRAIT_BASELINE ? [["antes",process.env.TRACKER_PORTRAIT_BASELINE]] : []),
    ["despues","http://127.0.0.1:5195"],
  ]) {
    const before = variant === "antes";
    const address = new URL(server.config.base,origin);
    address.searchParams.set("campaign",slug);
    for (const [role,actor] of [["director",dm],["jugador",player]]) {
      if (before && role === "jugador") continue;
      const page = await browser.newPage({locale:"es-ES",viewport:{width:1440,height:925}});
      if (!before) await page.route(`**/storage/v1/object/sign/campaign-files/allies/${failed.id}/**`,(route) => route.fulfill({status:404}));
      address.hash = "/login";
      await page.goto(address.href);
      await page.getByPlaceholder("Correo",{exact:false}).fill(actor.email);
      await page.locator('input[type="password"]').fill(password);
      await page.locator('button[type="submit"]').click();
      await page.locator(".app-identity").getByText("Tiranía de los dragones").waitFor();
      async function route(view) {
        address.hash = `/${view}`;
        await page.goto(address.href);
      }
      async function shot(label) {
        if (!output) return;
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({path:`${output}/${label}.jpg`,type:"jpeg",quality:84,fullPage:true});
      }
      for (const width of before ? [1440,390] : [1440,768,390]) {
        await page.setViewportSize({width,height:900});
        await route("npcs");
        const roster = page.locator(".portrait-list");
        for (const name of ["Escobert el Rojo","Ethvarn","Fergus Deerborn"]) {
          await roster.getByRole("heading",{name,exact:true}).waitFor();
        }
        const escobertCard = roster.locator("li").filter({has:page.getByRole("heading",{name:escobert.name,exact:true})});
        if (!before) {
          for (const card of await roster.locator("li.npc-card").all()) {
            const thumb = card.locator(".directory-portrait");
            const box = await thumb.boundingBox();
            assert.equal(box.width,64);
            assert.equal(box.height,64);
            assert.ok((await card.locator(".npc-card-identity").boundingBox()).width > 100);
          }
          const size = await escobertCard.locator("img").evaluate(async (img) => {
            await img.decode();
            return [getComputedStyle(img).objectFit,img.naturalWidth,img.naturalHeight,img.clientWidth,img.clientHeight];
          });
          assert.deepEqual(size,["cover",800,1440,62,62]);
          if (width === 1440 && role === "director") {
            const positions = await roster.locator(".npc-card-menu").evaluateAll((menus) =>
              menus.slice(0,3).map((menu) => menu.getBoundingClientRect().top));
            assert.ok(Math.max(...positions) - Math.min(...positions) <= 1,"menus align across cards in the same row");
          }
          const landscape = roster.locator("li.npc-card").filter({hasText:wide.name}).locator("img");
          assert.equal(await landscape.evaluate(async (img) => { await img.decode(); return img.naturalWidth; }),1920);
          const broken = roster.locator("li.npc-card").filter({hasText:failed.name});
          await broken.locator(".directory-portrait img").waitFor({state:"detached"});
          assert.equal(await escobertCard.getByText(organization.name).count(),1);
          assert.equal(await escobertCard.getByText("Aliado",{exact:true}).count(),1);
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
          assert.equal(await roster.getByText("Acciones",{exact:true}).count(),role === "director" ? 5 : 0);
        }
        if (width !== 768 || role === "director") await shot(`${variant}-${role}-${width}`);
      }
      if (!before) {
        await page.setViewportSize({width:role === "director" ? 1440 : 390,height:900});
        const card = page.locator(".npc-card").filter({hasText:escobert.name});
        await card.locator("button.directory-portrait").press("Enter");
        await page.getByRole("dialog").waitFor();
        await shot(`visor-${role}`);
        await page.keyboard.press("Escape");
        await card.getByRole("link",{name:"Ver perfil"}).click();
        assert.match(page.url(),new RegExp(`/npcs/${escobert.id}$`));
        await page.locator(".npc-profile").getByText("Vigila la entrada a la fortaleza.",{exact:false}).waitFor();
        await page.reload();
        await page.locator(".npc-profile").getByRole("heading",{name:escobert.name}).waitFor();
        await shot(`ficha-${role}`);
        await page.getByRole("link",{name:"Volver a PNJs"}).click();
        if (role === "director") {
          for (const [view,selector] of [["characters",".character-roster"],["organizations",".organization-grid"],["bestiary",".statblock-list"]]) {
            await route(view);
            const portrait = page.locator(`${selector} .directory-portrait img`).first();
            const dims = await portrait.evaluate(async (img) => {
              await img.decode();
              const box = img.parentElement.getBoundingClientRect();
              return [box.width,box.height,getComputedStyle(img).objectFit];
            });
            assert.deepEqual(dims,[64,64,"cover"]);
            await shot(view);
          }
        } else {
          ok(await director.from("campaigns").update({theme:"dark"}).eq("id",campaignId));
          await route("npcs");
          await page.reload();
          await page.locator('.app-shell[data-theme="dark"] .npc-card').first().waitFor();
          await shot("despues-jugador-390-oscuro");
        }
      }
      await page.close();
    }
  }
  console.log("Passed portrait geometry, fallbacks, detail URLs, roles, and responsive Chromium checks.");
} finally {
  await browser?.close();
  await server?.close();
  for (const remove of cleanup.reverse()) await remove();
}
