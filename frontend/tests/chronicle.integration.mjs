import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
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
  const spectator = await account("Spectator");
  const slug = `chronicle-${run}`;
  const campaignId = ok(await dm.login.rpc("manage_campaign", { action: "create", payload: { name: slug } }));
  const otherId = ok(await dm.login.rpc("manage_campaign", { action: "create", payload: { name: `other-${run}` } }));
  cleanup.push(() => admin.from("campaigns").delete().in("id", [campaignId, otherId]));
  const director = await scope(dm, campaignId);
  const other = await scope(dm, otherId);
  const member = await scope(player, campaignId);
  const onlooker = await scope(spectator, campaignId);
  const outside = await scope(player, otherId);
  for (const actor of [player, spectator]) {
    ok(await director.rpc("manage_campaign", { action: "invite", payload: { username: actor.username } }));
    for (const pageKey of ["tracker", "characters", "organizations"]) {
      ok(await director.rpc("manage_campaign", {
        action: "permission", payload: { userId: actor.user.id, pageKey, permission_level: "edit" },
      }));
    }
  }

  const group = ok(await member.rpc("create_inventory_group", { group_name: "Exploradores" }));
  const foreignGroup = ok(await other.rpc("create_inventory_group", { group_name: "Exploradores" }));
  const faction = await insert(director, "organizations", { name: "Círculo del faro" });
  const secondFaction = await insert(director, "organizations", { name: "Orden de la costa" });
  const character = await insert(member, "characters", { name: "Niebla" });
  const otherCharacter = await insert(onlooker, "characters", { name: "Bruma" });
  const award = { kind: "title", name: "Guardiana del faro", character_id: character.id, visibility: "recipient" };
  assert.ok((await member.from("campaign_achievements").insert(award)).error);
  const honor = await insert(director, "campaign_achievements", award);
  assert.equal(ok(await member.from("campaign_achievements").select("id").eq("id", honor.id)).length, 1);
  assert.equal(ok(await onlooker.from("campaign_achievements").select("id").eq("id", honor.id)).length, 0);
  assert.equal(ok(await other.from("campaign_achievements").select("id").eq("id", honor.id)).length, 0);
  assert.ok((await other.from("campaign_achievements").insert(award)).error);
  ok(await director.from("campaign_achievements").update({ visibility: "campaign" }).eq("id", honor.id));
  assert.equal(ok(await onlooker.from("campaign_achievements").select("id").eq("id", honor.id)).length, 1);
  const groupAward = await insert(director, "campaign_achievements", { kind: "achievement", name: "Exploradores", group_id: group });
  assert.equal(ok(await member.from("campaign_achievements").select("id").eq("id", groupAward.id)).length, 1);
  assert.equal(ok(await onlooker.from("campaign_achievements").select("id").eq("id", groupAward.id)).length, 0);
  ok(await director.from("campaign_achievements").delete().eq("id", honor.id));
  assert.equal(ok(await member.from("campaign_achievements").select("id").eq("id", honor.id)).length, 0);
  const letter = await insert(director, "campaign_documents", {
    kind: "letter", title: "Carta privada", body: "Presenta este sello en el faro", recipients: [character.id],
  });
  assert.equal(ok(await member.from("campaign_documents").select("id").eq("id", letter.id)).length, 1);
  assert.equal(ok(await onlooker.from("campaign_documents").select("id").eq("id", letter.id)).length, 0);
  assert.equal(ok(await outside.from("campaign_documents").select("id").eq("id", letter.id)).length, 0);
  assert.ok((await onlooker.from("document_reads").insert({ document_id: letter.id })).error);
  ok(await member.from("document_reads").insert({ document_id: letter.id }));
  assert.equal(ok(await member.from("document_reads").select("document_id").single()).document_id, letter.id);
  assert.ok((await member.from("campaign_documents").insert({
    kind: "letter", title: "Firma ajena", body: "Falsa", author_character_id: otherCharacter.id,
  })).error);
  const documentImage = `${campaignId}/${letter.id}/${randomUUID()}.png`;
  const imageData = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS3sAAAAASUVORK5CYII=", "base64");
  ok(await director.storage.from("campaign-documents").upload(documentImage,imageData,{ contentType: "image/png" }));
  cleanup.push(() => admin.storage.from("campaign-documents").remove([documentImage]));
  await insert(director, "document_images", { document_id: letter.id, path: documentImage });
  assert.ok(ok(await member.storage.from("campaign-documents").createSignedUrl(documentImage, 60)).signedUrl);
  assert.ok((await onlooker.storage.from("campaign-documents").createSignedUrl(documentImage, 60)).error);
  assert.equal(ok(await onlooker.from("document_images").select("id").eq("document_id",letter.id)).length,0);
  const rumor = await insert(member, "campaign_rumors", {
    title: "Luces en el faro", body: "Se distinguen tres luces", author_character_id: character.id,
  });
  assert.equal(rumor.author_user_id,player.user.id);
  assert.equal(rumor.status,"unverified");
  assert.ok((await member.from("campaign_rumors").update({ status: "confirmed" }).eq("id",rumor.id)).error);
  ok(await director.from("campaign_rumors").update({ status: "confirmed" }).eq("id",rumor.id));
  assert.equal(ok(await onlooker.from("campaign_rumors").select("status").eq("id",rumor.id).single()).status,"confirmed");
  assert.equal(ok(await outside.from("campaign_rumors").select("id").eq("id",rumor.id)).length,0);
  const notice = await insert(member, "investigation_nodes", { kind: "rumor", entity_id: rumor.id });
  const proof = await insert(member, "investigation_nodes", { kind: "document", entity_id: letter.id });
  const edge = await insert(member, "investigation_edges", { source: notice.id, target: proof.id, label: "El sello coincide" });
  assert.equal(ok(await onlooker.from("investigation_nodes").select("id").eq("id",proof.id)).length,0);
  assert.equal(ok(await onlooker.from("investigation_edges").select("id").eq("id",edge.id)).length,0);
  assert.ok((await onlooker.from("investigation_edges").insert({ source: notice.id,target: proof.id })).error);
  const position = ok(await member.from("investigation_nodes").update({ x: 25 }).eq("id",notice.id).select("x").single());
  assert.equal(position.x,25);
  const groupLetter = await insert(director, "campaign_documents", {
    kind: "contract", title: "Contrato del grupo", body: "Proteged el faro", groups: [group],
  });
  assert.equal(ok(await member.from("campaign_documents").select("id").eq("id", groupLetter.id)).length, 1);
  assert.equal(ok(await onlooker.from("campaign_documents").select("id").eq("id", groupLetter.id)).length, 0);
  assert.ok((await director.from("campaign_documents").insert({
    kind: "letter", title: "Grupo remoto", body: "Fuera de campaña", groups: [foreignGroup],
  })).error);
  const npc = await insert(director, "allies", { name: "Vigía", alignment: "neutral" });
  const secondNpc = await insert(director, "allies", { name: "Capitana" });
  const creatures = await Promise.all(["Hidra", "Grifo"].map((name) => insert(director, "creatures", { name })));
  const map = await insert(director, "maps", { name: "Costa de la Espada" });
  const longMap = await insert(director, "maps", { name: "Greenest", description: "La villa se extiende junto al río. ".repeat(22) });
  const shortMap = await insert(director, "maps", { name: "Puerto", description: "La costa al amanecer." });
  const dot = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS3sAAAAASUVORK5CYII=", "base64");
  const captureDir = process.env.TRACKER_ATLAS_CAPTURE_DIR;
  const captureMap = process.env.TRACKER_ATLAS_CAPTURE_MAP;
  if (captureDir) await mkdir(captureDir, { recursive: true });
  async function capture(atlasPage, name) {
    if (!captureDir) return;
    await atlasPage.evaluate(async () => {
      await document.fonts.ready;
      await document.querySelector(".atlas-image-plane img")?.decode();
      window.scrollTo(0, 0);
    });
    await atlasPage.screenshot({ path: join(captureDir, name + ".jpg"), fullPage: true, type: "jpeg", quality: 84 });
  }
  for (const record of [map, longMap, shortMap]) {
    const mapPath = `maps/${record.id}/${randomUUID()}.png`;
    ok(await director.storage.from("campaign-files").upload(mapPath, new Blob([record.id === map.id && captureMap ? await readFile(captureMap) : dot], { type: "image/png" })));
    cleanup.push(() => admin.storage.from("campaign-files").remove([mapPath]));
    ok(await director.from("maps").update({ is_active: true, file_path: mapPath }).eq("id", record.id));
  }
  const places = await Promise.all(["Faro viejo", "Embarcadero"].map((title) => insert(director, "points_of_interest", {
    title, map_id: map.id, latitude: 10, longitude: 10,
  })));
  await Promise.all(Object.entries({
    city: "Ciudad de prueba", dungeon: "Mazmorra de prueba", landmark: "Monumento de prueba", quest: "Misión de prueba",
  }).map(([poi_type,title], n) => insert(director,"points_of_interest",{
    title, poi_type, map_id: map.id, latitude: 30+n*10, longitude: 30+n*10,
  })));
  await insert(director,"map_events",{ title: "Evento de prueba", event_type: "event", map_id: map.id, latitude: 25, longitude: 50 });
  const foreignNpc = await insert(other, "allies", { name: "Vigía remoto", alignment: "neutral" });
  const chapter = await insert(director, "chronicle_chapters", { title: "El faro" });
  const foreignChapter = await insert(other, "chronicle_chapters", { title: "Otro faro" });
  const sessionDraft = {
    title: "Tormenta azul", played_on: "2026-11-26", chapter_id: chapter.id,
    summary: "<p>Hallamos el <strong>faro</strong>.</p>", rewards: "Tres monedas", decisions: "Navegar", consequences: "La marea sube",
    notes: "El vigía conoce la ruta", attendance: [character.id], links: [{ npc_id: npc.id }, { organization_id: faction.id }],
  };
  assert.ok((await action(member, "save_session", sessionDraft)).error);
  assert.ok((await action(director, "save_session", { ...sessionDraft, chapter_id: foreignChapter.id })).error);
  assert.ok((await action(director, "save_session", { ...sessionDraft, links: [{ npc_id: foreignNpc.id }] })).error);
  assert.ok((await action(director, "save_session", { ...sessionDraft, attendance: [character.id, character.id] })).error);
  assert.ok((await action(director, "save_session", { ...sessionDraft, links: [{ npc_id: npc.id }, { npc_id: npc.id }] })).error);
  ok(await action(director, "save_session", sessionDraft));
  const session = ok(await director.from("chronicle_sessions").select().single());
  ok(await director.from("chronicle_sessions").update({
    summary: '<p style="color: green">Hallamos el <strong>faro</strong>.</p>',
  }).eq("id", session.id));
  assert.deepEqual(ok(await member.from("chronicle_sessions").select()), []);
  assert.deepEqual(ok(await member.from("chronicle_notes").select()), []);
  assert.deepEqual(ok(await member.from("chronicle_attendance").select()), []);
  assert.equal(ok(await director.from("chronicle_notes").select().single()).notes, sessionDraft.notes);

  const reputation = { organization_id: faction.id, group_id: group };
  const score = async (client = member) => ok(await client.from("faction_reputation").select().eq("group_id", group).eq("organization_id", faction.id));
  assert.equal((await score())[0].score, 0);
  assert.deepEqual(await score(onlooker), []);
  assert.deepEqual(await score(outside), []);
  assert.ok((await action(member, "reputation", { ...reputation, delta: 5, reason: "No autorizado" })).error);
  assert.ok((await action(director, "reputation", { ...reputation, delta: 5, reason: "    " })).error);
  assert.ok((await action(director, "reputation", { ...reputation, group_id: foreignGroup, delta: 5, reason: "Otra campaña" })).error);
  ok(await action(director, "reputation", { ...reputation, delta: 2147483647, reason: "Rescate", session_id: session.id }));
  assert.equal((await score())[0].score, 100);
  assert.deepEqual(ok(await member.from("faction_reputation_history").select()), []);
  ok(await action(director, "reputation", { ...reputation, delta: -2147483648, reason: "Traición" }));
  assert.equal((await score())[0].score, -100);
  ok(await action(director, "reputation", { ...reputation, visible: false }));
  assert.deepEqual(await score(), []);
  assert.deepEqual(ok(await member.from("faction_reputation_history").select()), []);
  ok(await action(director, "reputation", { ...reputation, visible: true }));
  assert.equal(ok(await member.from("faction_reputation_history").select().single()).requested, -2147483648);

  const deposit = { group_id: group, operation: "deposit", denomination: "gp", quantity: 10 };
  assert.ok((await movement(onlooker, deposit)).error);
  assert.ok((await movement(member, { ...deposit, group_id: foreignGroup })).error);
  const retry = randomUUID();
  const duplicates = await Promise.all([movement(member, deposit, retry), movement(member, deposit, retry)]);
  duplicates.forEach(ok);
  assert.ok((await movement(member, { ...deposit, quantity: 11 }, retry)).error);
  const wallet = async (client, column, id, denomination = "gp") => ok(await client.from("treasury_wallet").select("balance").eq(column, id).eq("denomination", denomination).single()).balance;
  assert.equal(await wallet(member, "group_id", group), 10);

  const transfer = { ...deposit, operation: "to_character", character_id: character.id, quantity: 7 };
  assert.ok((await movement(member, { ...transfer, character_id: otherCharacter.id })).error);
  const parallel = await Promise.all([movement(member, transfer), movement(member, transfer)]);
  assert.equal(parallel.filter(({ error }) => !error).length, 1);
  assert.equal(await wallet(member, "group_id", group), 3);
  assert.equal(await wallet(member, "character_id", character.id), 7);
  assert.deepEqual(ok(await onlooker.from("treasury_wallet").select().eq("character_id", character.id)), []);
  ok(await movement(member, { ...transfer, operation: "to_group", quantity: 3 }));
  assert.equal(await wallet(member, "group_id", group), 6);

  const personalItem = await insert(member, "character_inventory", {
    character_id: character.id, item_name: "Amuleto", quantity: 2, description: "De coral",
  });
  const itemTransfer = { group_id: group, character_id: character.id, quantity: 2, operation: "to_group", item_id: personalItem.id };
  const itemRaces = await Promise.all([movement(member, itemTransfer), movement(member, itemTransfer)]);
  assert.equal(itemRaces.filter(({ error }) => !error).length, 1);
  const groupItem = ok(await member.from("inventory_group_contributions").select().eq("group_id", group).single());
  assert.equal(groupItem.details.description, "De coral");
  ok(await movement(member, { ...itemTransfer, operation: "to_character", item_id: groupItem.id, quantity: 1 }));
  assert.equal(ok(await member.from("character_inventory").select().eq("character_id", character.id).single()).description, "De coral");

  const quest = await insert(director, "chronicle_quests", { title: "Encontrar el faro" });
  const closure = {
    session_id: session.id, movements: [{ ...transfer, operation: "distribution", quantity: 2 }],
    reputation: [{ ...reputation, delta: 5, reason: "Misión cumplida" }],
    quests: [{ id: quest.id, status: "completed" }], npcs: [{ id: npc.id, alignment: "allied" }],
  };
  assert.ok((await action(member, "close", closure)).error);
  assert.ok((await action(director, "close", { ...closure, npcs: [{ id: foreignNpc.id, alignment: "allied" }] })).error);
  assert.equal(await wallet(member, "group_id", group), 6);
  assert.equal((await score())[0].score, -100);
  assert.equal(ok(await director.from("chronicle_quests").select().single()).status, "active");
  assert.deepEqual(ok(await member.from("chronicle_sessions").select()), []);
  (await Promise.all([action(director, "close", closure), action(director, "close", closure)])).forEach(ok);
  assert.equal(await wallet(member, "group_id", group), 4);
  assert.equal(ok(await member.from("chronicle_sessions").select().single()).status, "closed");
  assert.equal(ok(await member.from("chronicle_quests").select().single()).status, "completed");
  assert.equal(ok(await director.from("allies").select().eq("id", npc.id).single()).alignment, "allied");
  assert.equal((await score())[0].score, -95);
  assert.deepEqual(ok(await member.from("chronicle_notes").select()), []);
  assert.equal(ok(await director.from("treasury_history").select().eq("operation", "distribution").single()).author_id, dm.user.id);

  const resource = await insert(director, "resources", { name: "Suministro anterior", quantity: 4, notes: "Existente" });
  const visibility = (client, entity_kind, id, mode, recipients = []) => client.rpc("manage_visibility", {
    entity_kind, target: String(id), visibility: mode, recipients,
  });
  const path = { map_id: map.id, name: "Ruta costera", waypoints: places.map(({ id }) => id) };
  assert.ok((await member.from("campaign_map_routes").insert(path)).error);
  assert.ok((await director.from("campaign_map_routes").insert({ ...path, waypoints: [places[0].id, -1] })).error);
  const route = await insert(director, "campaign_map_routes", path);
  assert.equal(ok(await member.from("campaign_map_routes").select("id").eq("id",route.id)).length, 1);
  assert.equal(ok(await other.from("campaign_map_routes").select("id").eq("id",route.id)).length, 0);
  ok(await visibility(director, "points_of_interest", places[0].id, "individual", [character.id]));
  assert.equal(ok(await member.from("campaign_map_routes").select("id").eq("id",route.id)).length, 1);
  assert.equal(ok(await onlooker.from("campaign_map_routes").select("id").eq("id",route.id)).length, 0);
  ok(await visibility(director, "points_of_interest", places[0].id, "discovered"));
  ok(await visibility(director, "campaign_map_routes", route.id, "hidden"));
  assert.equal(ok(await member.from("campaign_map_routes").select("id").eq("id",route.id)).length, 0);
  assert.equal(ok(await director.from("campaign_map_routes").select("id").eq("id",route.id)).length, 1);
  const link = await insert(director, "document_links", { document_id: letter.id, npc_id: npc.id });
  assert.equal(ok(await member.from("document_links").select("id").eq("id",link.id)).length,1);
  assert.equal(ok(await onlooker.from("document_links").select("id").eq("id",link.id)).length,0);
  assert.ok((await member.from("document_links").insert({ document_id: letter.id, creature_id: creatures[0].id })).error);
  assert.ok((await director.from("document_links").insert({ document_id: letter.id, npc_id: foreignNpc.id })).error);
  ok(await visibility(director, "allies", npc.id, "hidden"));
  assert.equal(ok(await member.from("document_links").select("id").eq("id",link.id)).length,0);
  ok(await visibility(director, "allies", npc.id, "discovered"));
  const secret = await insert(director, "entity_secrets", {
    kind: "organizations", entity_id: String(faction.id), label: "Sede oculta", content: "Detrás del faro",
  });
  assert.equal(ok(await member.from("entity_secrets").select("id").eq("id",secret.id)).length,0);
  assert.ok((await member.from("entity_secrets").insert({
    kind: "organizations", entity_id: String(faction.id), label: "Otro", content: "Texto",
  })).error);
  ok(await director.from("entity_secrets").update({ audience: "characters", recipients: [character.id] }).eq("id",secret.id));
  assert.equal(ok(await member.from("entity_secrets").select("content").eq("id",secret.id).single()).content,"Detrás del faro");
  assert.equal(ok(await onlooker.from("entity_secrets").select("id").eq("id",secret.id)).length,0);
  assert.equal(ok(await other.from("entity_secrets").select("id").eq("id",secret.id)).length,0);
  ok(await visibility(director, "organizations", faction.id, "hidden"));
  assert.equal(ok(await member.from("entity_secrets").select("id").eq("id",secret.id)).length,0);
  ok(await visibility(director, "organizations", faction.id, "discovered"));
  assert.ok((await visibility(member, "organizations", faction.id, "hidden")).error);
  assert.ok((await visibility(director, "allies", foreignNpc.id, "hidden")).error);
  const factionArtwork = `organizations/${faction.id}/${randomUUID()}.png`;
  ok(await director.storage.from("campaign-files").upload(factionArtwork, new Blob(["image"], { type: "image/png" })));
  cleanup.push(() => admin.storage.from("campaign-files").remove([factionArtwork]));
  ok(await director.from("organizations").update({ image_path: factionArtwork }).eq("id", faction.id));
  assert.ok(ok(await member.storage.from("campaign-files").createSignedUrl(factionArtwork, 60)).signedUrl);
  ok(await visibility(director, "organizations", faction.id, "hidden"));
  const updates = (client) => client.from("campaign_activity").select("id").eq("entity_kind", "organizations").eq("entity_id", String(faction.id));
  assert.ok(ok(await updates(director)).length > 0);
  assert.deepEqual(ok(await updates(member)), []);
  assert.deepEqual(ok(await member.from("organizations").select("id").eq("id", faction.id)), []);
  assert.deepEqual(await score(), []);
  assert.deepEqual(ok(await member.from("chronicle_links").select("id").eq("organization_id", faction.id)), []);
  assert.ok((await member.storage.from("campaign-files").createSignedUrl(factionArtwork, 60)).error);
  ok(await visibility(director, "organizations", faction.id, "individual", [character.id]));
  assert.equal(ok(await member.from("organizations").select("id").eq("id", faction.id).single()).id, faction.id);
  assert.deepEqual(ok(await onlooker.from("organizations").select("id").eq("id", faction.id)), []);
  assert.ok(ok(await member.storage.from("campaign-files").createSignedUrl(factionArtwork, 60)).signedUrl);
  assert.ok((await onlooker.storage.from("campaign-files").createSignedUrl(factionArtwork, 60)).error);
  ok(await visibility(director, "organizations", faction.id, "discovered"));
  const { toHarptosDay, fromHarptosDay } = await import("../src/harptos.js");
  const midsummer = toHarptosDay(1492, 9, 1);
  assert.equal(fromHarptosDay(midsummer + 1).label, "Shieldmeet");
  assert.equal(fromHarptosDay(toHarptosDay(1493, 9, 1) + 1).label, "Eleasis");
  assert.ok((await member.rpc("set_harptos_date", { day_number: midsummer })).error);
  ok(await director.rpc("set_harptos_date", { day_number: midsummer }));
  const advances = await Promise.all([director.rpc("set_harptos_date", { advance: 1 }), director.rpc("set_harptos_date", { advance: 1 })]);
  advances.forEach(ok);
  assert.equal(ok(await member.from("harptos_clock").select("world_day").single()).world_day, midsummer + 2);
  const travel = await insert(director, "harptos_events", { title: "Viaje por la costa", kind: "travel", duration: 3, world_day: midsummer, session_id: session.id });
  const secretEvent = await insert(director, "harptos_events", { title: "Reunión secreta", private: true, world_day: midsummer });
  assert.deepEqual(ok(await member.from("harptos_events").select("id")), [{ id: travel.id }]);
  assert.ok(ok(await director.from("harptos_events").select("id").eq("id", secretEvent.id).single()));
  assert.deepEqual(ok(await outside.from("harptos_events").select("id")), []);

  // Exercise the app's regular browser entry points with persisted data.
  server = await createServer({ server: { host: "127.0.0.1", port: 5178, strictPort: true } });
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.TRACKER_TEST_CHROMIUM || undefined });
  const page = await browser.newPage({ locale: "es-ES" });
  page.on("pageerror", (error) => console.error(error));
  const base = new URL(server.config.base, "http://127.0.0.1:5178");
  base.searchParams.set("campaign", slug);
  async function openAs(actor) {
    const loginUrl = new URL(base);
    loginUrl.hash = "/chronicle";
    const anonymousRequests = [];
    const track = (request) => {
      if (request.url().includes("/rest/v1/")) anonymousRequests.push(new URL(request.url()).pathname);
    };
    page.on("request", track);
    await page.goto(loginUrl.href);
    await page.getByRole("heading", { name: "Iniciar sesión" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Crónica de aventuras" }).count(), 0);
    assert.equal(await page.getByText(slug, { exact: true }).count(), 0);
    assert.deepEqual(anonymousRequests, []);
    page.off("request", track);
    await page.getByPlaceholder("Correo", { exact: false }).fill(actor.email);
    await page.locator('input[type="password"]').fill(password);
    await page.locator('button[type="submit"]').click();
    await page.getByRole("heading", { name: "Crónica de aventuras" }).waitFor();
  }

  await openAs(dm);
  const createMenu = page.locator("header details").filter({ has: page.getByText("Crear", { exact: true }) });
  await createMenu.locator("summary").click();
  await createMenu.getByRole("button", { name: "Añadir PNJ", exact: true }).click();
  const npcDialog = page.getByRole("dialog", { name: "Añadir PNJ", exact: true });
  await npcDialog.getByPlaceholder("Nombre", { exact: true }).fill("Mensajera de prueba");
  await npcDialog.getByRole("button", { name: "Crear organización vinculada" }).click();
  await npcDialog.getByRole("textbox", { name: "Nombre de la nueva organización" }).fill("Gremio del camino");
  await npcDialog.getByRole("button", { name: "Guardar organización" }).click();
  await npcDialog.locator("option:checked").filter({ hasText: "Gremio del camino" }).waitFor({ state: "attached" });
  assert.equal(await npcDialog.getByPlaceholder("Nombre", { exact: true }).inputValue(), "Mensajera de prueba");
  await npcDialog.getByRole("button", { name: "Añadir PNJ", exact: true }).click();
  await npcDialog.waitFor({ state: "hidden" });
  const savedNpc = ok(await director.from("allies").select("organization_id").eq("name","Mensajera de prueba").single());
  assert.equal(ok(await director.from("organizations").select("name").eq("id",savedNpc.organization_id).single()).name,"Gremio del camino");

  await page.getByRole("button", { name: "Inicio", exact: true }).click();
  await page.getByRole("heading", { name: "Panel del director" }).waitFor();
  await page.getByRole("heading", { name: "Actividad reciente", exact: true }).waitFor();
  await page.getByRole("button", { name: "Calendario", exact: true }).click();
  await page.getByRole("heading", { name: "Viaje por la costa" }).waitFor();
  await page.getByText("Sesión real · 2026-11-26", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Crónica de aventuras", exact: true }).click();
  const sidebar = page.getByRole("navigation", { name: "Menú de campaña" });
  await page.getByRole("button", { name: "Contraer navegación" }).click();
  assert.ok(await sidebar.getByRole("button", { name: "Inventario" }).isVisible());
  await page.getByRole("button", { name: "Expandir navegación" }).click();
  await page.getByRole("button", { name: "Localizaciones y mapas", exact: true }).click();
  await page.getByRole("heading", { name: "Atlas de campaña", exact: true }).waitFor();
  const headingActions = page.locator(".atlas-page .page-actions");
  const controls = headingActions.locator("select,button");
  const positions = () => controls.evaluateAll((nodes) => nodes.map((node) => {
    const { x,y,width,height } = node.getBoundingClientRect();
    return [x + window.scrollX,y + window.scrollY,width,height];
  }));
  await headingActions.getByLabel("Mapa",{ exact: true }).selectOption(String(map.id));
  const firstPositions = await positions();
  assert.equal(firstPositions.length,3);
  assert.equal(await page.locator(".atlas-description").count(),0);
  await headingActions.getByLabel("Mapa",{ exact: true }).selectOption(String(shortMap.id));
  await page.getByText(shortMap.description,{ exact: true }).waitFor();
  assert.deepEqual(await positions(),firstPositions);
  assert.equal(await page.getByRole("button",{ name: "Ver descripción completa" }).count(),0);
  await headingActions.getByLabel("Mapa",{ exact: true }).selectOption(String(longMap.id));
  const readMore = page.getByRole("button",{ name: "Ver descripción completa" });
  await readMore.waitFor();
  assert.deepEqual(await positions(),firstPositions);
  await readMore.click();
  assert.deepEqual(await positions(),firstPositions);
  await page.getByRole("button",{ name: "Contraer descripción" }).click();
  await headingActions.getByLabel("Mapa",{ exact: true }).selectOption(String(map.id));
  const legend = page.locator(".atlas-legend");
  await legend.locator("summary").click();
  const colors = {
    event: ["rgb(91, 155, 213)", "rgb(30, 95, 168)"], quest: ["rgb(255, 197, 90)", "rgb(217, 123, 16)"],
    location: ["rgb(114, 194, 114)", "rgb(46, 125, 50)"], city: ["rgb(255, 224, 130)", "rgb(199, 154, 0)"],
    dungeon: ["rgb(156, 114, 214)", "rgb(81, 45, 168)"], landmark: ["rgb(78, 205, 196)", "rgb(0, 121, 107)"],
  };
  for (const [kind, [center, edge]] of Object.entries(colors)) {
    const pin = page.locator(`[data-marker-category="${kind}"]`).first();
    await pin.waitFor();
    const { width, height } = await pin.boundingBox();
    assert.equal(width, 16);
    assert.equal(height, width);
    const paint = await pin.evaluate((node) => getComputedStyle(node).backgroundImage);
    assert.equal(paint,`radial-gradient(circle, ${center} 0%, ${edge} 100%)`);
    assert.equal(paint,await legend.locator(`[data-swatch-category="${kind}"]`)
      .evaluate((node) => getComputedStyle(node).backgroundImage));
  }
  const zoomedPin = page.locator('[data-marker-category="location"]').first();
  await page.getByRole("button", { name: "Acercar", exact: true }).click();
  const zoomedBounds = await zoomedPin.boundingBox();
  assert.equal(zoomedBounds.width, 16);
  assert.equal(zoomedBounds.height, 16);
  await page.getByRole("button", { name: "Alejar", exact: true }).click();
  const locationFilter = legend.getByRole("checkbox",{ name: "Localizaciones", exact: true });
  await locationFilter.uncheck();
  assert.equal(await page.locator('[data-marker-category="location"]').count(),0);
  assert.equal(await page.locator(".atlas-places").getByRole("button",{ name: /Faro viejo/ }).count(),0);
  await locationFilter.check();
  assert.equal(await page.locator('[data-marker-category="location"]').count(),2);
  const accountMenu = page.locator('summary[aria-label="Cuenta y preferencias"]');
  await accountMenu.click();
  const language = page.locator(".language-setting select");
  await language.selectOption("en");
  await legend.getByRole("checkbox",{ name: "Dungeons", exact: true }).waitFor();
  await language.selectOption("ca");
  await legend.getByRole("checkbox",{ name: "Masmorres", exact: true }).waitFor();
  await language.selectOption("es");
  await accountMenu.click();
  await legend.locator("summary").click();
  assert.equal(await locationFilter.isVisible(),false);
  const plane = page.locator(".atlas-image-plane");
  const beforePan = await plane.evaluate((node) => Number.parseFloat(node.style.left));
  await page.locator(".atlas-canvas").press("ArrowLeft");
  assert.ok(Math.abs(await plane.evaluate((node) => Number.parseFloat(node.style.left)) - beforePan - 32) < 0.01);
  await page.locator(".atlas-places").getByRole("button", { name: /Faro viejo/ }).click();
  await page.getByRole("region", { name: "Faro viejo" }).waitFor();
  await page.getByRole("button", { name: "Cerrar punto del mapa" }).click();
  await page.getByRole("button", { name: "Acercar", exact: true }).click();
  await page.getByRole("button", { name: "Pantalla completa", exact: true }).click();
  await page.getByRole("button", { name: "Salir de pantalla completa", exact: true }).click();
  await page.getByRole("button", { name: /Gestionar mapas|Administrar mapas|Gestión de mapas/i }).click();
  await page.getByRole("dialog").waitFor();
  await page.getByRole("dialog").getByRole("button", { name: "Cerrar", exact: true }).click();
  const routePanel = page.locator(".atlas-routes");
  const routeSummary = routePanel.locator("summary").first();
  const routeSelect = headingActions.getByLabel("Mapa", { exact: true });
  const trace = plane.locator("polyline");
  await routeSummary.click();
  await routePanel.getByRole("button", { name: path.name, exact: true }).waitFor();
  assert.equal(await routePanel.count(), 1);
  assert.equal(await page.locator(".atlas-map").count(), 1);
  await routePanel.getByRole("button", { name: "Trazar ruta" }).click();
  await page.getByRole("dialog").getByLabel("Nombre", { exact: true }).fill("Ruta del faro");
  await page.getByRole("dialog").locator("form select").nth(0).selectOption(String(places[0].id));
  const cityPoint = ok(await director.from("points_of_interest").select("id,longitude,latitude").eq("map_id",map.id).eq("poi_type","city").single());
  await page.getByRole("dialog").locator("form select").nth(1).selectOption(String(cityPoint.id));
  const writeRequests = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/campaign_map_routes")) writeRequests.push(request);
  });
  await page.getByRole("dialog").locator("form").evaluate((form) => {
    form.requestSubmit();
    form.requestSubmit();
  });
  await routePanel.getByRole("button", { name: "Ruta del faro", exact: true }).waitFor();
  const coordinates = `${places[0].longitude},${places[0].latitude} ${cityPoint.longitude},${cityPoint.latitude}`;
  await trace.waitFor({ state: "attached" });
  assert.equal(await trace.getAttribute("points"), coordinates);
  await page.getByRole("button", { name: "Acercar", exact: true }).click();
  await page.locator(".atlas-canvas").press("ArrowLeft");
  await page.getByRole("button", { name: "Pantalla completa", exact: true }).click();
  await trace.waitFor({ state: "attached" });
  assert.equal(await trace.getAttribute("points"), coordinates);
  await page.getByRole("button", { name: "Salir de pantalla completa", exact: true }).click();

  const routeEntry = routePanel.locator("li").filter({ has: page.getByRole("button", { name: "Ruta del faro", exact: true }) });
  await routeEntry.getByRole("button", { name: "Editar ruta" }).click();
  await page.getByRole("dialog").getByLabel("Nombre", { exact: true }).fill("Ruta del faro revisada");
  await page.getByRole("dialog").getByRole("button", { name: "Guardar ruta" }).click();
  await routePanel.getByRole("button", { name: "Ruta del faro revisada", exact: true }).waitFor();
  await page.reload();
  await routeSelect.selectOption(String(map.id));
  await routeSummary.click();
  await routePanel.getByRole("button", { name: "Ruta del faro revisada", exact: true }).click();
  await trace.waitFor({ state: "attached" });
  assert.equal(await trace.getAttribute("points"), coordinates);
  assert.equal(await routePanel.locator("ul > li").count(), 2);
  const persistedRoutes = ok(await director.from("campaign_map_routes").select("id").eq("map_id",map.id));
  assert.deepEqual((await routePanel.locator("[data-route-id]").evaluateAll((rows) =>
    rows.map((row) => row.dataset.routeId))).sort(), persistedRoutes.map(({ id }) => id).sort());
  assert.equal(writeRequests.length, 1);
  assert.equal(persistedRoutes.length, 2);
  await capture(page, "rutas-director-escritorio");

  for (const target of [longMap, shortMap, longMap]) {
    await routeSelect.selectOption(String(target.id));
    await routeSummary.click();
    const empty = routePanel.getByText("No hay rutas visibles en este mapa.", { exact: true });
    await empty.waitFor();
    assert.equal(await empty.count(), 1);
    assert.equal(await routePanel.count(), 1);
    assert.equal(await page.locator(".atlas-map").count(), 1);
    assert.equal(await trace.count(), 0);
  }
  await capture(page, "rutas-mapa-vacio");
  assert.equal(ok(await director.from("campaign_map_routes").select("id").eq("map_id",map.id)).length, 2);
  await routeSelect.selectOption(String(map.id));
  await routeSummary.click();
  assert.equal(await trace.count(), 0);
  const editedRoute = routePanel.locator("li").filter({ has: page.getByRole("button", { name: "Ruta del faro revisada", exact: true }) });
  await editedRoute.getByRole("button", { name: "Eliminar ruta" }).click();
  await editedRoute.getByRole("button", { name: "Confirmar eliminación" }).click();
  await editedRoute.waitFor({ state: "detached" });
  await page.reload();
  await routeSelect.selectOption(String(map.id));
  await routeSummary.click();
  await routePanel.getByRole("button", { name: path.name, exact: true }).waitFor();
  assert.equal(await routePanel.getByRole("button", { name: "Ruta del faro revisada", exact: true }).count(), 0);
  await insert(director, "campaign_map_routes", { ...path, name: "Camino público", waypoints: [places[0].id,cityPoint.id] });
  await page.locator('summary[aria-label="Buscar en la campaña"]').click();
  await page.getByRole("searchbox", { name: "Buscar en la campaña" }).fill("Vigía");
  await page.getByRole("button", { name: /Vigía/ }).click();
  await page.locator(`#npc_id-${npc.id}`).waitFor();
  await page.getByRole("button", { name: "Crónica de aventuras", exact: true }).click();
  const chronicle = page.locator(".chronicle");
  await chronicle.getByText("Galería", { exact: true }).click();
  await chronicle.getByLabel("Imagen", { exact: true }).setInputFiles({
    name: "faro.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS3sAAAAASUVORK5CYII=", "base64"),
  });
  await chronicle.getByLabel("Pie de foto", { exact: true }).fill("El faro al alba");
  await chronicle.getByRole("button", { name: "Subir imagen", exact: true }).click();
  const useCover = chronicle.getByRole("button", { name: "Usar en portada", exact: true });
  await useCover.waitFor();
  const image = ok(await director.from("chronicle_images").select().single());
  cleanup.push(() => admin.storage.from("chronicle-images").remove([image.object_path]));
  const publicClient = createClient(url, key, options);
  assert.ok((await publicClient.storage.from("chronicle-images").createSignedUrl(image.object_path, 60)).error);
  await useCover.click();
  await page.waitForFunction(() => {
    const cover = document.querySelector(".chronicle-cover img");
    return cover?.complete && cover.naturalWidth > 0;
  });
  await chronicle.getByRole("button", { name: "Sesiones", exact: true }).click();
  await page.getByRole("button", { name: "Nueva sesión", exact: true }).click();
  await page.getByLabel("Título", { exact: true }).fill("Epílogo");
  await page.getByLabel("Fecha", { exact: true }).fill("2026-11-27");
  await page.getByRole("textbox", { name: "Resumen", exact: true }).fill("Al alba");
  await page.getByLabel("Notas privadas del director", { exact: true }).fill("Solo DM");
  const attendancePicker = page.getByRole("group", { name: "Asistencia" });
  await attendancePicker.getByRole("button", { name: "Seleccionar toda la asistencia" }).click();
  const organizationPicker = page.getByRole("group", { name: "Organizaciones", exact: true });
  await organizationPicker.getByRole("checkbox", { name: faction.name }).check();
  await organizationPicker.getByRole("searchbox").fill(secondFaction.name);
  await organizationPicker.getByRole("checkbox", { name: secondFaction.name }).focus();
  await page.keyboard.press("Space");
  assert.equal(await organizationPicker.getByText("2 seleccionados", { exact: true }).count(), 1);
  const otherPickers = [
    ["PNJ", [npc.name, secondNpc.name]],
    ["Criaturas", creatures.map(({ name }) => name)],
    ["Lugares", places.map(({ title }) => title)],
  ];
  for (const [name, options] of otherPickers) {
    const picker = page.getByRole("group", { name, exact: true });
    for (const option of options) await picker.getByRole("checkbox", { name: option, exact: true }).check();
  }
  await page.getByRole("button", { name: "Guardar sesión", exact: true }).click();
  await page.getByRole("heading", { name: "Epílogo", exact: true }).waitFor();
  await page.reload();
  await page.getByRole("heading", { name: "Epílogo", exact: true }).waitFor();
  await page.getByRole("button", { name: "Editar sesión" }).click();
  assert.equal(await attendancePicker.getByRole("checkbox", { checked: true }).count(), 2);
  assert.equal(await organizationPicker.getByRole("checkbox", { checked: true }).count(), 2);
  for (const [name] of otherPickers) {
    assert.equal(await page.getByRole("group", { name, exact: true }).getByRole("checkbox", { checked: true }).count(), 2);
  }
  await organizationPicker.getByRole("button", { name: `Quitar ${secondFaction.name}` }).click();
  await page.getByRole("button", { name: "Guardar sesión", exact: true }).click();
  await page.getByRole("button", { name: "Guardar sesión", exact: true }).waitFor({ state: "hidden" });
  const epilogue = ok(await director.from("chronicle_sessions").select("id").eq("title", "Epílogo").single());
  assert.deepEqual(ok(await director.from("chronicle_links").select("organization_id").eq("session_id", epilogue.id).not("organization_id", "is", null)),
    [{ organization_id: faction.id }]);
  await page.getByRole("button", { name: "Publicar resumen", exact: true }).click();
  await page.getByText("Al alba", { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector(".chronicle .chronicle-panel time")?.parentElement.textContent.includes("Publicada"));
  await page.getByRole("searchbox", { name: "Buscar en la crónica" }).fill("Tormenta");
  await page.getByRole("heading", { name: "Tormenta azul", exact: true }).waitFor();
  assert.equal(await page.locator('.chronicle-panel p[style="color: green"]').count(), 0);
  await page.locator(".chronicle-panel strong").filter({ hasText: "faro" }).waitFor();
  await page.getByRole("button", { name: "Círculo del faro", exact: true }).click();
  await page.getByRole("heading", { name: "Reputación", exact: true }).waitFor();
  await page.getByLabel("Motivo", { exact: true }).fill("Ayuda en la costa");
  await page.getByRole("button", { name: "+5", exact: true }).click();
  await page.waitForFunction(() => document.querySelector("meter")?.value === -90);
  const orgPanel = page.locator('[id^="organization_id-"]');
  for (const name of [secondFaction.name, faction.name, secondFaction.name]) {
    await page.getByRole("button", { name, exact: true }).click();
    await orgPanel.getByRole("heading", { name, exact: true }).waitFor();
    assert.equal(await orgPanel.count(), 1);
    assert.equal(await orgPanel.getByRole("button", { name: "Editar ficha", exact: true }).count(), 1);
    assert.equal(await orgPanel.getByRole("button", { name: "Galería", exact: true }).count(), 1);
  }

  await browser.close();
  browser = await chromium.launch({ executablePath: process.env.TRACKER_TEST_CHROMIUM || undefined });
  const playerPage = await browser.newPage({ locale: "es-ES" });
  const loginUrl = new URL(base);
  loginUrl.hash = "/login";
  await playerPage.goto(loginUrl.href);
  await playerPage.getByPlaceholder("Correo", { exact: false }).fill(player.email);
  await playerPage.locator('input[type="password"]').fill(password);
  await playerPage.locator('button[type="submit"]').click();
  await playerPage.getByRole("heading", { name: "Atlas de campaña", exact: true }).waitFor();
  const desktop = playerPage.viewportSize();
  await playerPage.setViewportSize({ width: 390, height: 844 });
  await playerPage.locator("#atlas-map-select").selectOption(String(map.id));
  const playerRoutes = playerPage.locator(".atlas-routes");
  await playerRoutes.locator("summary").click();
  const publicRoute = playerRoutes.getByRole("button", { name: "Camino público", exact: true });
  await publicRoute.click();
  await playerPage.locator(".atlas-image-plane polyline").waitFor({ state: "attached" });
  assert.equal(await playerRoutes.count(), 1);
  assert.equal(await playerRoutes.getByRole("button", { name: path.name, exact: true }).count(), 0);
  assert.equal(await playerRoutes.getByRole("button", { name: /Trazar ruta|Editar ruta|Eliminar ruta/ }).count(), 0);
  assert.ok(await playerPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await capture(playerPage, "rutas-jugador-movil");
  await playerPage.setViewportSize(desktop);
  await playerPage.getByRole("button", { name: "Crónica de aventuras", exact: true }).click();
  await playerPage.getByRole("heading", { name: "Epílogo", exact: true }).waitFor();
  assert.equal(await playerPage.getByText("Solo DM", { exact: true }).count(), 0);
  assert.equal(await playerPage.getByRole("button", { name: "Nueva sesión", exact: true }).count(), 0);
  await playerPage.locator(".chronicle").getByRole("button", { name: "Galería", exact: true }).click();
  await playerPage.waitForFunction(() => document.querySelector(".chronicle-cover img")?.naturalWidth > 0);
  const legacyDiary = await insert(director, "diary_entries", { title: "Registro anterior", content: "Debe conservarse" });
  assert.equal(ok(await member.from("diary_entries").select("content").eq("id", legacyDiary.id).single()).content, "Debe conservarse");
  const draft = { title: "Bitácora privada", content: "Solo la tripulación", visibility: "private", session_id: session.id, author_character_id: character.id };
  assert.ok((await onlooker.from("diary_entries").insert(draft)).error);
  const submitted = await insert(member, "diary_entries", draft);
  assert.equal(submitted.author_character_name, "Niebla");
  assert.equal(submitted.author_account_name, player.username);
  assert.deepEqual(ok(await onlooker.from("diary_entries").select("id").eq("id", submitted.id)), []);
  assert.equal(ok(await director.from("diary_entries").select("title").eq("id", submitted.id).single()).title, draft.title);
  assert.ok((await onlooker.from("campaign_comments").insert({
    diary_id: submitted.id, body: "No debería verlo", author_character_id: otherCharacter.id,
  })).error);
  assert.deepEqual(ok(await onlooker.from("diary_entries").update({ content: "Alteración" }).eq("id", submitted.id).select("id")), []);

  await playerPage.getByRole("button", { name: "Crónica de aventuras", exact: true }).click();
  await playerPage.getByRole("button", { name: "Entradas del diario", exact: true }).click();
  const entryCard = playerPage.locator(".chronicle-panel").filter({ has: playerPage.getByRole("heading", { name: draft.title }) });
  await entryCard.getByLabel("Añadir imagen", { exact: true }).setInputFiles({
    name: "bitacora.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS3sAAAAASUVORK5CYII=", "base64"),
  });
  await entryCard.getByRole("img", { name: draft.title }).waitFor();
  const diaryPath = ok(await member.from("diary_entries").select("image_path").eq("id", submitted.id).single()).image_path;
  cleanup.push(() => admin.storage.from("campaign-files").remove([diaryPath]));
  assert.ok((await onlooker.storage.from("campaign-files").createSignedUrl(diaryPath, 60)).error);
  ok(await member.from("diary_entries").update({ visibility: "shared" }).eq("id", submitted.id));
  assert.ok(ok(await onlooker.storage.from("campaign-files").createSignedUrl(diaryPath, 60)).signedUrl);
  ok(await onlooker.from("campaign_comments").insert({
    diary_id: submitted.id, body: "Anotado", author_character_id: otherCharacter.id,
  }));
  assert.equal(ok(await member.from("campaign_comments").select("body").eq("diary_id", submitted.id).single()).body, "Anotado");
  ok(await member.from("diary_entries").update({ visibility: "private" }).eq("id", submitted.id));
  assert.deepEqual(ok(await onlooker.from("campaign_comments").select("body").eq("diary_id", submitted.id)), []);
  assert.ok((await onlooker.storage.from("campaign-files").createSignedUrl(diaryPath, 60)).error);
  ok(await member.from("diary_entries").delete().eq("id", submitted.id).select().single());
  ok(await member.storage.from("campaign-files").remove([diaryPath]));

  const questDraft = {
    title: "Recuperar el mapa", author_character_id: character.id, visibility: "private", priority: "high",
    objectives: [{ title: "Encontrar la llave", done: false }], participants: [character.id, otherCharacter.id],
    organization_ids: [faction.id, secondFaction.id], session_id: session.id,
  };
  assert.ok((await onlooker.from("chronicle_quests").insert(questDraft)).error);
  assert.ok((await member.from("chronicle_quests").insert({ ...questDraft, status: "completed" })).error);
  assert.ok((await member.from("chronicle_quests").insert({ ...questDraft, npc_ids: [foreignNpc.id] })).error);
  assert.ok((await member.from("chronicle_quests").insert({ ...questDraft, participants: [character.id, character.id] })).error);
  const proposal = await insert(member, "chronicle_quests", questDraft);
  assert.deepEqual(proposal.organization_ids, [faction.id, secondFaction.id]);
  assert.deepEqual(ok(await onlooker.from("chronicle_quests").select("id").eq("id", proposal.id)), []);
  assert.ok((await member.from("chronicle_quests").update({ rewards: "Oro" }).eq("id", proposal.id)).error);
  assert.ok((await member.from("chronicle_quests").update({ status: "failed" }).eq("id", proposal.id)).error);
  ok(await member.from("chronicle_quests").update({ proposed_status: "completed" }).eq("id", proposal.id));
  ok(await director.from("chronicle_quests").update({ status: "completed", rewards: "Oro" }).eq("id", proposal.id));
  await playerPage.reload();
  await playerPage.getByRole("button", { name: "Misiones", exact: true }).click();
  const questCard = playerPage.locator(".chronicle-panel").filter({ has: playerPage.getByRole("heading", { name: questDraft.title }) });
  await questCard.getByRole("checkbox", { name: "Encontrar la llave" }).click();
  await questCard.getByRole("checkbox", { name: "Encontrar la llave", checked: true }).waitFor();
  await playerPage.reload();
  await playerPage.getByRole("button", { name: "Misiones", exact: true }).click();
  await questCard.getByText("Recompensas: Oro", { exact: true }).waitFor();
  assert.ok(await questCard.getByRole("checkbox", { name: "Encontrar la llave" }).isChecked());

  await playerPage.setViewportSize({ width: 390, height: 844 });
  const mobileMenu = playerPage.getByRole("button", { name: "Menú de campaña" });
  assert.equal(await playerPage.getByRole("navigation", { name: "Menú de campaña" }).isVisible(), false);
  await mobileMenu.click();
  await playerPage.getByRole("button", { name: "Inventario", exact: true }).click();
  await playerPage.getByRole("heading", { name: "Monedero personal", exact: true }).waitFor();
  await playerPage.getByRole("button", { name: "Grupal", exact: true }).click();
  await playerPage.getByRole("heading", { name: "Monedero", exact: true }).waitFor();
  assert.equal(await mobileMenu.getAttribute("aria-expanded"), "false");
  assert.equal(await playerPage.getByRole("heading", { name: "Crónica de aventuras" }).count(), 0);
  const inventory = playerPage.locator(".group-inventory");
  assert.match(await inventory.locator(".treasury-wallet").textContent(), /Oro4/);
  for (const name of ["Ingresar dinero","Retirar","Transferir","Repartir","Añadir objeto"]) {
    assert.equal(await inventory.getByRole("button", { name, exact: true }).isVisible(),true);
  }
  assert.equal(await inventory.locator(".treasury-wallet .coin-icon").count(),5);
  await capture(playerPage, "inventario-grupal-movil");
  await inventory.getByRole("button", { name: "Ingresar dinero", exact: true }).click();
  const movementDialog = playerPage.getByRole("dialog");
  await movementDialog.getByLabel("Tipo", { exact: true }).selectOption("sp");
  await movementDialog.getByRole("spinbutton", { name: "Cantidad", exact: true }).fill("2");
  await movementDialog.getByRole("button", { name: "Registrar movimiento", exact: true }).click();
  await playerPage.waitForFunction(() => document.querySelector(".treasury-wallet")?.textContent.includes("Plata2"));

  await playerPage.getByRole("button", { name: "Personal", exact: true }).click();
  const personal = playerPage.locator(".personal-inventory");
  await personal.getByRole("heading", { name: "Monedero personal", exact: true }).waitFor();
  assert.equal(await personal.locator(".treasury-wallet .coin-icon").count(),5);
  await personal.getByRole("button", { name: "Transferir con el grupo" }).click();
  await movementDialog.getByLabel("Tipo", { exact: true }).selectOption("sp");
  await capture(playerPage, "transferencia-personal");
  await movementDialog.getByRole("button", { name: "Registrar movimiento", exact: true }).click();
  await movementDialog.waitFor({ state:"hidden" });
  assert.equal(await wallet(member,"group_id",group,"sp"),1);
  assert.equal(await wallet(member,"character_id",character.id,"sp"),1);
  const equipmentItem = await insert(member,"character_inventory",{ character_id: character.id,item_name:"Escudo de prueba",quantity:1 });
  assert.equal(equipmentItem.equipped,false);
  assert.equal(equipmentItem.attuned,false);
  assert.equal(ok(await member.from("character_inventory").update({ equipped:true,attuned:true }).eq("id",equipmentItem.id)
    .select("equipped,attuned").single()).equipped,true);
  assert.equal(ok(await onlooker.from("character_inventory").update({attuned:false}).eq("id",equipmentItem.id).select("id")).length,0);
  await playerPage.evaluate(() => window.dispatchEvent(new Event("focus")));
  await personal.getByRole("checkbox",{ name:"Sintonizado",exact:true }).first().waitFor();
  await capture(playerPage, "inventario-personal-movil");
  await personal.getByRole("button", { name: "Transferir con el grupo" }).click();
  await movementDialog.getByLabel("Operación", { exact: true }).selectOption("to_group");
  await movementDialog.getByLabel("Tipo", { exact: true }).selectOption("sp");
  await movementDialog.getByRole("button", { name: "Registrar movimiento", exact: true }).click();
  await movementDialog.waitFor({ state:"hidden" });
  assert.equal(await wallet(member,"group_id",group,"sp"),2);
  assert.equal(await wallet(member,"character_id",character.id,"sp"),0);

  const encounter = ok(await director.from("encounters").insert({ title: "Batalla de prueba", session_id: session.id, experience: 50, rewards: "Tesoro reservado" }).select("id").single());
  const encounterAward = await insert(director, "campaign_achievements", {
    kind: "recognition", name: "Defensa del faro", character_id: character.id, encounter_id: encounter.id, quest_id: quest.id,
  });
  assert.equal(ok(await member.from("campaign_achievements").select("id").eq("id",encounterAward.id)).length,0);
  const step = (client, action, expected, loot = []) =>
    client.rpc("encounter_step", { target: encounter.id, action, expected, loot });
  await insert(director, "encounter_combatants", {
    encounter_id: encounter.id, name: "Guardian secreto", creature_id: null, maximum_hp: 30, hp: 30, initiative: 18, player_visible: false, notes: "reservadas",
  });
  const publicUnit = await insert(director, "encounter_combatants", {
    encounter_id: encounter.id, name: character.name, character_id: character.id, maximum_hp: 12, hp: 12, initiative: 13,
  });
  assert.deepEqual(ok(await member.rpc("visible_encounter_turns", { target: encounter.id })), []);
  assert.ok((await step(member, "start", 0)).error);
  ok(await step(director, "start", 0));
  const encounterList = ok(await member.rpc("visible_encounters"));
  assert.equal(encounterList.find(({ id }) => id === encounter.id).rewards,null);
  assert.equal(ok(await member.from("encounters").select("id").eq("id",encounter.id)).length,0);
  assert.deepEqual(ok(await outside.rpc("visible_encounters")),[]);
  const turns = ok(await member.rpc("visible_encounter_turns", { target: encounter.id }));
  assert.deepEqual(turns.map(({ id, name }) => [id,name]), [[publicUnit.id,character.name]]);
  assert.ok(!Object.hasOwn(turns[0],"hp"));
  assert.deepEqual(ok(await member.from("encounter_combatants").select()), []);
  assert.deepEqual(ok(await outside.rpc("visible_encounter_turns", { target: encounter.id })), []);
  const parallelTurns = await Promise.all([step(director,"next",1),step(director,"next",1)]);
  assert.equal(parallelTurns.filter(({ error }) => !error).length,1);
  assert.ok(ok(await member.rpc("visible_encounter_turns", { target: encounter.id }))[0].current);
  ok(await step(director,"next",2));
  assert.equal(ok(await director.from("encounters").select("round").eq("id",encounter.id).single()).round,2);
  const currentCoins = await wallet(member, "group_id", group);
  assert.ok((await step(director, "complete", 3, [deposit, { ...deposit, quantity: -1 }])).error);
  assert.equal(await wallet(member, "group_id", group), currentCoins);
  ok(await step(director, "complete", 3, [deposit]));
  assert.equal(await wallet(member, "group_id", group), currentCoins + deposit.quantity);
  assert.equal(ok(await director.from("treasury_history").select("encounter_id").eq("encounter_id",encounter.id).single()).encounter_id, encounter.id);
  assert.ok((await step(director, "complete", 3, [deposit])).error);
  assert.equal(ok(await member.rpc("visible_encounters")).find(({ id }) => id === encounter.id).rewards,"Tesoro reservado");
  assert.equal(ok(await member.from("campaign_achievements").select("id").eq("id",encounterAward.id)).length,1);

  const legacy = new URL(base);
  legacy.hash = "/resources";
  await playerPage.goto(legacy.href);
  await playerPage.getByText("Recursos del Grupo", { exact: true }).click();
  await playerPage.getByText(resource.name, { exact: true }).waitFor();
  assert.equal(ok(await member.from("resources").select("quantity").eq("id", resource.id).single()).quantity, 4);
  assert.equal(ok(await member.from("inventory_group_contributions").select("id").eq("name", resource.name)).length, 0);

  await playerPage.getByLabel("Añadir imagen", { exact: true }).setInputFiles({
    name: "amuleto.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS3sAAAAASUVORK5CYII=", "base64"),
  });
  await playerPage.getByRole("link", { name: "Ampliar imagen de Amuleto" }).waitFor();
  const artwork = ok(await member.from("inventory_group_contributions").select("artwork_path").eq("id", groupItem.id).single()).artwork_path;
  cleanup.push(() => admin.storage.from("inventory-artwork").remove([artwork]));
  assert.ok((await onlooker.storage.from("inventory-artwork").createSignedUrl(artwork, 60)).error);
  assert.ok((await onlooker.rpc("set_inventory_artwork", { item: groupItem.id, path: null, previous_path: artwork })).error);
  ok(await movement(member, { ...itemTransfer, operation: "to_character", item_id: groupItem.id, quantity: 1 }));
  assert.equal(ok(await member.from("character_inventory").select("artwork_path").eq("artwork_path", artwork).single()).artwork_path, artwork);
  assert.ok(ok(await member.storage.from("inventory-artwork").createSignedUrl(artwork, 60)).signedUrl);

  const manageGroup = (client, action, party, group_name = null) =>
    client.rpc("manage_inventory_group", { action, party, group_name });
  assert.ok((await manageGroup(member, "rename", group, "Sin permiso")).error);
  assert.ok((await manageGroup(director, "archive", foreignGroup)).error);
  assert.ok((await manageGroup(director, "rename", group, "   ")).error);
  ok(await manageGroup(director, "rename", group, "Exploradores del faro"));
  assert.equal(ok(await member.from("inventory_groups").select("name").eq("id", group).single()).name, "Exploradores del faro");
  const impact = ok(await manageGroup(director, "impact", group));
  assert.equal(impact.members, 1);
  assert.equal(impact.coins.gp, currentCoins + deposit.quantity);
  assert.ok(impact.history > 0);
  const shop = await insert(director, "campaign_shops", { name: "Mercader del faro", npc_id: npc.id, available: true });
  const product = await insert(director, "shop_products", { shop_id: shop.id, name: "Cuerda nueva", price: 2, sell_price: 1, stock: 1 });
  const imagePath = `${campaignId}/${product.id}/${randomUUID()}.png`;
  const productImage = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS3sAAAAASUVORK5CYII=", "base64");
  ok(await director.storage.from("merchant-artwork").upload(imagePath,productImage,{ contentType: "image/png" }));
  cleanup.push(() => admin.storage.from("merchant-artwork").remove([imagePath]));
  ok(await director.from("shop_products").update({ artwork_path: imagePath }).eq("id",product.id));
  assert.ok(ok(await member.storage.from("merchant-artwork").createSignedUrl(imagePath,60)).signedUrl);
  const unrelated = await account("Unrelated");
  assert.ok((await unrelated.login.storage.from("merchant-artwork").createSignedUrl(imagePath,60)).error);
  const order = { request_id: randomUUID(), target: product.id, buyer: character.id, action: "buy", units: 1, item: null, ceiling: 2 };
  const trade = (client, params) => client.rpc("trade_at_shop",params);
  assert.ok((await trade(outside,order)).error);
  assert.ok((await trade(onlooker,order)).error);
  const starting = await wallet(member,"character_id",character.id);
  assert.ok((await trade(member,{ ...order, ceiling: 1 })).error);
  const orders = await Promise.all([trade(member,order),trade(member,order)]);
  orders.forEach(ok);
  assert.equal(await wallet(member,"character_id",character.id),starting-2);
  assert.equal(ok(await director.from("shop_products").select("stock").eq("id",product.id).single()).stock,0);
  assert.ok((await trade(member,{ ...order, request_id: randomUUID() })).error);
  const gear = ok(await member.from("character_inventory").select("id").eq("character_id",character.id).eq("item_name",product.name).single());
  assert.equal(ok(await member.rpc("shop_sellable",{ target: product.id,buyer: character.id }))[0].id,gear.id);
  assert.deepEqual(ok(await onlooker.rpc("shop_sellable",{ target: product.id,buyer: character.id })),[]);
  const sale = { ...order, request_id: randomUUID(), action: "sell", item: gear.id, ceiling: 1 };
  ok(await trade(member,sale));
  assert.equal(await wallet(member,"character_id",character.id),starting-1);
  assert.equal(ok(await director.from("shop_products").select("stock").eq("id",product.id).single()).stock,1);
  assert.ok((await trade(member,{ ...sale, request_id: randomUUID() })).error);
  assert.equal(ok(await onlooker.from("shop_transactions").select("id")).length,0);
  assert.equal(ok(await director.from("shop_transactions").select("id")).length,2);
  ok(await director.from("campaign_shops").update({ faction_id: faction.id, reputation_minimum: 25, discount: 50 }).eq("id",shop.id));
  ok(await action(director,"reputation",{ ...reputation, delta: 200, reason: "Mercado" }));
  const discounted = await insert(director,"shop_products",{ shop_id: shop.id, name: "Aceite", price: 4,stock: 1 });
  const discountOrder = { ...order, request_id: randomUUID(),target: discounted.id,ceiling: 2 };
  ok(await trade(member,discountOrder));
  assert.equal(await wallet(member,"character_id",character.id),starting-3);
  const expensive = await insert(director,"shop_products",{ shop_id: shop.id, name: "Carro", price: 1000,stock: 1 });
  assert.ok((await trade(member,{ ...order, request_id: randomUUID(),target: expensive.id,ceiling: 1000 })).error);
  assert.equal(ok(await director.from("shop_products").select("stock").eq("id",expensive.id).single()).stock,1);
  assert.equal(await wallet(member,"character_id",character.id),starting-3);
  ok(await manageGroup(director, "archive", group));
  assert.ok((await movement(member, deposit)).error);
  assert.equal(await wallet(member, "group_id", group), currentCoins + deposit.quantity);
  assert.equal(ok(await manageGroup(director, "impact", group)).history, impact.history);
  const token = ok(await other.rpc("manage_campaign_invitation", { action: "issue" }));
  const inviteUrl = new URL(base);
  // The query string deliberately names the wrong campaign. Postgres resolves the token.
  inviteUrl.searchParams.set("invite", token);
  inviteUrl.hash = "register";
  const invitedPage = await browser.newPage({ locale: "es-ES" });
  const inviteUsername = `Invitado ${run}`;
  await invitedPage.goto(inviteUrl.href);
  await invitedPage.getByPlaceholder(/Usuario/).fill(inviteUsername);
  await invitedPage.getByPlaceholder(/Correo/).fill(`invite-ui-${run}@example.com`);
  await invitedPage.locator('input[type="password"]').nth(0).fill(password);
  await invitedPage.locator('input[type="password"]').nth(1).fill(password);
  await invitedPage.locator('form button[type="submit"]').click();
  await invitedPage.getByRole("heading", { name: "Inicio de campaña", exact: true }).waitFor();
  const joinedUrl = new URL(invitedPage.url());
  assert.equal(joinedUrl.searchParams.get("campaign"), `other-${run}`);
  assert.equal(joinedUrl.searchParams.has("invite"), false);
  const invitedAccount = ok(await admin.from("profiles").select("id").eq("username",inviteUsername).single());
  cleanup.push(() => admin.auth.admin.deleteUser(invitedAccount.id));
  assert.deepEqual(ok(await admin.from("campaign_members").select("campaign_id,is_director").eq("user_id",invitedAccount.id)),
    [{ campaign_id: otherId, is_director: false }]);
  await invitedPage.reload();
  await invitedPage.getByRole("heading", { name: "Inicio de campaña", exact: true }).waitFor();
  assert.equal(ok(await admin.from("page_permissions").select("page_key").eq("user_id",invitedAccount.id)).length,6);
  // Organization membership and reputation use the same scoped records as sheets and commerce.
  const alliance = await insert(director, "organizations", { name: "Liga de la Brújula" });
  const visitors = ok(await member.rpc("create_inventory_group", { group_name: "Compañía de la Brújula" }));
  const envoy = await insert(director, "allies", { name: "Iria del Puerto", role: "Enviada", organization_id: alliance.id });
  const hiddenEnvoy = await insert(director, "allies", { name: "Enlace secreto", organization_id: alliance.id });
  const recruit = await insert(director, "allies", { name: "Recluta del muelle" });
  ok(await visibility(director, "allies", hiddenEnvoy.id, "hidden"));
  const manageFaction = (client, action, fields = {}) => client.rpc("manage_faction_reputation", {
    action, payload: { organization_id: alliance.id, ...fields },
  });
  const addMember = { kind: "character", member_id: character.id };
  assert.ok((await manageFaction(member,"member",addMember)).error);
  assert.ok((await manageFaction(other,"member",addMember)).error);
  ok(await manageFaction(director,"member",addMember));
  ok(await manageFaction(director,"member",addMember));
  const roster = (client) => client.rpc("organization_character_members",{ faction: alliance.id });
  assert.deepEqual(ok(await roster(member)).map(({ id }) => id),[character.id]);
  assert.deepEqual(ok(await roster(outside)),[]);
  ok(await manageFaction(director,"member",{ ...addMember, remove: true }));
  assert.deepEqual(ok(await roster(member)),[]);
  ok(await manageFaction(director,"member",addMember));
  ok(await manageFaction(director,"member",{ kind: "npc", member_id: envoy.id, role: "Capitana" }));
  assert.equal(ok(await member.from("allies").select("role").eq("id",envoy.id).single()).role,"Capitana");
  assert.deepEqual(ok(await member.from("allies").select("id").eq("organization_id",alliance.id)),[{ id: envoy.id }]);

  const groupScores = async (client) => ok(await client.rpc("group_reputation",{ faction: alliance.id }).eq("group_id",visitors));
  const individual = { character_id: character.id, score: 60, previous_score: 0, previous_shared: false, reason: "Salvó el puerto" };
  assert.ok((await manageFaction(member,"individual",individual)).error);
  assert.ok((await manageFaction(other,"individual",individual)).error);
  assert.ok((await manageFaction(director,"individual",{...individual, score:101})).error);
  assert.ok((await manageFaction(director,"individual",{...individual, reason:"  "})).error);
  for (const result of await Promise.all([manageFaction(director,"individual",individual),manageFaction(director,"individual",individual)])) ok(result);
  assert.equal(ok(await member.from("character_reputation").select("score").eq("organization_id",alliance.id).single()).score,60);
  assert.equal(ok(await member.from("character_reputation_history").select("reason").eq("organization_id",alliance.id).single()).reason,individual.reason);
  assert.deepEqual(ok(await onlooker.from("character_reputation").select().eq("organization_id",alliance.id)),[]);
  assert.deepEqual(ok(await onlooker.from("character_reputation_history").select().eq("organization_id",alliance.id)),[]);
  assert.deepEqual(await groupScores(outside),[]);

  const baseChange = { group_id: visitors, previous_score: 0, score: 20, reason: "Pacto de escolta" };
  for (const result of await Promise.all([manageFaction(director,"base",baseChange),manageFaction(director,"base",baseChange)])) ok(result);
  assert.equal(ok(await member.from("faction_reputation_history").select("reason").eq("organization_id",alliance.id).single()).reason,baseChange.reason);
  assert.ok((await manageFaction(director,"base",{ ...baseChange,score:40 })).error);

  assert.equal((await groupScores(director))[0].effective_score,50);
  const privateProjection = (await groupScores(member))[0];
  assert.equal(privateProjection.effective_score,20);
  assert.equal(privateProjection.average_score,null);
  assert.equal(privateProjection.active_characters,null);
  assert.equal(privateProjection.influence,null);

  // Joining with a missing score adds one zero. Assigning a score does not require
  // belonging to this organization, and leaving recalculates without writing the base.
  ok(await onlooker.from("inventory_group_members").insert({ group_id: visitors }));
  assert.equal((await groupScores(director))[0].effective_score,35);
  assert.deepEqual(ok(await member.rpc("group_reputation",{ faction:alliance.id,target_character:otherCharacter.id })),[]);
  assert.equal(ok(await director.rpc("group_reputation",{ faction:alliance.id,target_character:otherCharacter.id }))[0].group_id,visitors);
  ok(await manageFaction(director,"individual",{ ...individual,character_id:otherCharacter.id,
    score:-100,shared:true,reason:"Quebrantó el pacto" }));
  assert.equal((await groupScores(director))[0].effective_score,10);
  assert.equal((await groupScores(member))[0].effective_score,-5);
  ok(await manageFaction(director,"individual",{ ...individual,previous_score:60,shared:true,reason:"Gesta conocida" }));
  assert.equal((await groupScores(member))[0].effective_score,10);
  ok(await manageFaction(director,"weight",{ weight:100 }));
  assert.equal((await groupScores(member))[0].effective_score,0);
  ok(await manageFaction(director,"base",{ ...baseChange,previous_score:20,score:-100 }));
  assert.equal((await groupScores(member))[0].effective_score,-100);
  ok(await manageFaction(director,"base",{ ...baseChange,previous_score:-100,score:100 }));
  ok(await onlooker.from("inventory_group_members").delete().eq("group_id",visitors));
  assert.equal((await groupScores(member))[0].effective_score,100);
  ok(await member.from("inventory_group_members").delete().eq("group_id",visitors));
  const emptyGroup = (await groupScores(director))[0];
  assert.equal(emptyGroup.active_characters,0);
  assert.equal(emptyGroup.average_score,0);
  assert.equal(emptyGroup.effective_score,100);
  ok(await member.from("inventory_group_members").insert({ group_id:visitors }));
  ok(await manageFaction(director,"base",{ ...baseChange,previous_score:100,score:20 }));
  ok(await manageFaction(director,"weight",{ weight:50 }));
  ok(await visibility(director, "organizations", alliance.id, "hidden"));
  assert.deepEqual(await groupScores(member),[]);
  assert.deepEqual(ok(await roster(member)),[]);
  assert.deepEqual(ok(await member.from("character_reputation").select().eq("organization_id",alliance.id)),[]);
  ok(await visibility(director, "organizations", alliance.id, "discovered"));

  // An existing consumer uses the same shared score as the player-facing panel.
  ok(await director.from("campaign_shops").update({ faction_id:alliance.id,reputation_minimum:45,discount:50 }).eq("id",shop.id));
  const navigatorProduct = await insert(director,"shop_products",{ shop_id:shop.id,name:"Brújula",price:2,stock:1 });
  const compassPurchase = { ...order,request_id:randomUUID(),target:navigatorProduct.id,ceiling:1 };
  ok(await manageFaction(director,"individual",{ ...individual,previous_score:60,previous_shared:true,reason:"Reservado" }));
  assert.ok((await trade(member,compassPurchase)).error);
  ok(await manageFaction(director,"individual",{ ...individual,previous_score:60,shared:true,reason:"Anuncio del puerto" }));
  ok(await trade(member,compassPurchase));

  const reputationUrl = new URL(base);
  reputationUrl.hash = "/organizations";
  async function openAlliance(inPage) {
    await inPage.goto(reputationUrl.href);
    await inPage.reload();
    await inPage.getByRole("button",{ name:alliance.name,exact:true }).click();
    const panel = inPage.locator(".organization-profile");
    await panel.getByRole("heading",{ name:"Reputación individual",exact:true }).waitFor();
    return panel;
  }
  const directorPage = await browser.newPage({ locale:"es-ES", viewport:{ width:1440,height:1050 } });
  await directorPage.goto(reputationUrl.href);
  await directorPage.getByPlaceholder("Correo",{ exact:false }).fill(dm.email);
  await directorPage.locator('input[type="password"]').fill(password);
  await directorPage.locator('button[type="submit"]').click();
  await directorPage.getByRole("button",{ name:alliance.name,exact:true }).click();
  const directorOrg = directorPage.locator(".organization-profile");
  await directorOrg.getByText("3 en total · 1 PJ · 2 PNJ").waitFor();
  await directorOrg.getByRole("button",{ name:"Añadir miembro" }).click();
  const membershipEditor = directorPage.getByRole("dialog");
  await membershipEditor.getByLabel("Tipo de miembro").selectOption("npc");
  await membershipEditor.getByLabel("Miembro",{ exact:true }).selectOption(String(recruit.id));
  await membershipEditor.getByLabel("Rango o función").fill("Vigía");
  await membershipEditor.getByRole("button",{ name:"Guardar pertenencia" }).click();
  await directorOrg.getByText("4 en total · 1 PJ · 3 PNJ").waitFor();
  directorPage.once("dialog",(dialog) => dialog.accept());
  await directorOrg.getByRole("button",{ name:`Retirar a ${recruit.name}`,exact:true }).click();
  await directorOrg.getByText("3 en total · 1 PJ · 2 PNJ").waitFor();
  await directorOrg.getByLabel("Grupo",{ exact:true }).selectOption(String(visitors));
  await directorOrg.getByLabel("Personaje",{ exact:true }).selectOption(String(character.id));
  await directorOrg.getByRole("button",{ name:"Configurar influencia" }).click();
  await directorPage.getByRole("dialog").getByLabel("Peso de la influencia (%)").fill("75");
  await directorPage.getByRole("button",{ name:"Guardar influencia" }).click();
  await directorOrg.getByText("Promedio individual +60 · 1 PJ activos · peso 75 %").waitFor();
  await directorOrg.getByRole("button",{ name:"Editar reputación individual" }).click();
  const individualEditor = directorPage.getByRole("dialog");
  await individualEditor.getByLabel("Reputación individual",{ exact:true }).fill("70");
  await individualEditor.getByLabel("Motivo del cambio").fill("Defendió la brújula");
  await individualEditor.getByRole("button",{ name:"Guardar reputación" }).click();
  await directorOrg.getByText("Promedio individual +70 · 1 PJ activos · peso 75 %").waitFor();
  await capture(directorPage,"director-organizacion-reputacion");
  await directorOrg.getByRole("button",{ name:"Historial individual" }).click();
  await directorPage.getByRole("dialog").getByText(/Anuncio del puerto/).waitFor();
  await capture(directorPage,"director-historial-individual");
  await directorPage.keyboard.press("Escape");

  const playerOrg = await openAlliance(playerPage);
  await playerOrg.getByText("2 en total · 1 PJ · 1 PNJ").waitFor();
  assert.equal(await playerOrg.getByText(hiddenEnvoy.name).count(),0);
  assert.equal(await playerOrg.getByRole("button",{ name:"Añadir miembro" }).count(),0);
  assert.equal(await playerOrg.getByRole("button",{ name:"Editar reputación individual" }).count(),0);
  await playerOrg.getByLabel("Grupo",{ exact:true }).selectOption(String(visitors));
  await playerOrg.getByText("Efectiva compartida",{ exact:true }).waitFor();
  await capture(playerPage,"jugador-organizacion");
  await playerOrg.getByRole("button",{ name:character.name,exact:true }).click();
  await playerPage.locator(".character-sections").getByRole("button",{ name:"Reputación",exact:true }).click();
  const characterReputation = playerPage.locator(".individual-reputation");
  await characterReputation.getByLabel("Organización",{ exact:true }).selectOption(String(alliance.id));
  await characterReputation.getByText(/70 · Aliado/).waitFor();
  await characterReputation.getByText(/base \+20 · efectiva compartida \+73/).waitFor();
  assert.ok(await playerPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await capture(playerPage,"jugador-ficha-reputacion");
  console.log("Passed chronicle, reputation, atomic treasury, access controls and browser checks.");
} finally {
  await browser?.close();
  await server?.close();
  for (const remove of cleanup.reverse()) await remove();
}
