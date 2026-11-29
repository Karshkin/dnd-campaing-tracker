import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { createServer } from "vite";

const url = process.env.VITE_SUPABASE_URL;
const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const serviceKey = process.env.TRACKER_TEST_SERVICE_KEY;
assert.ok(url && key && serviceKey, "Set the local Supabase URL, anon key and test service key");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname),
  "Tests must run against a disposable local Supabase project");

const vite = await createServer({ server: { middlewareMode: true, watch: null, hmr: false }, appType: "custom" });
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, serviceKey, options);
const outsider = createClient(url, key, options);
const run = randomUUID().slice(0, 8);
const password = `Player-${run}!23`;
const playerEmail = `player-${run}@example.com`;
const secondEmail = `second-${run}@example.com`;
const adminEmail = `dm-${run}@example.com`;
const cleanup = [];

function ok({ data, error }) {
  assert.ifError(error);
  return data;
}

async function request(api, path, method, body) {
  const response = await api(path, { method, body });
  const result = await response.json();
  assert.ok(response.ok, `${method ?? "GET"} ${path}: ${result?.detail}`);
  return result;
}

function formFile(filename, type, data, shared) {
  const form = new FormData();
  form.append("file", new File([data], filename, { type }));
  if (shared !== undefined) form.append("shared", String(shared));
  return form;
}

try {
  const dm = ok(await admin.auth.admin.createUser({
    email: adminEmail, password, email_confirm: true, user_metadata: { username: `DM ${run}` },
  })).user;
  cleanup.push(() => admin.auth.admin.deleteUser(dm.id));
  ok(await admin.from("profiles").update({ is_admin: true }).eq("id", dm.id));
  const dmAccount = createClient(url, key, options);
  const dmSession = ok(await dmAccount.auth.signInWithPassword({ email: adminEmail, password })).session;
  const campaignId = ok(await dmAccount.rpc("manage_campaign", {
    action: "create", payload: { name: `Campaign ${run}` },
  }));
  const otherCampaignId = ok(await dmAccount.rpc("manage_campaign", {
    action: "create", payload: { name: `Other ${run}` },
  }));
  cleanup.push(() => admin.from("campaigns").delete().in("id", [campaignId, otherCampaignId]));
  const otherSlug = `other-${run}`;
  assert.ok((await outsider.rpc("registration_campaign", { link_slug: otherSlug })).error);
  for (const table of ["campaigns", "maps", "points_of_interest", "resources", "chronicle_sessions", "inventory_groups", "organizations"]) {
    const { data, error } = await outsider.from(table).select("id").limit(1);
    assert.ok(error?.code === "42501" || data?.length === 0, `Anonymous access to ${table}`);
  }
  const { campaigns, is_superadmin: elevated } = ok(await dmAccount.rpc("manage_campaign", { action: "directory" }));
  assert.equal(elevated, true);
  assert.equal(campaigns.find(({ id }) => id === campaignId).slug, `campaign-${run}`);
  const scopedClient = (campaign) => createClient(url, key, {
    ...options, global: { headers: { "x-campaign-id": campaign } },
  });
  const dmClient = scopedClient(campaignId);
  ok(await dmClient.auth.setSession(dmSession));
  globalThis.location = { search: `?campaign=${campaignId}` };
  const { campaignRequest: api, supabase, readProfile } = await vite.ssrLoadModule("/src/campaign.js");
  const player = ok(await supabase.auth.signUp({
    email: playerEmail, password,
    options: { data: { username: `Player ${run}`, is_admin: true } },
  })).user;
  cleanup.push(() => admin.auth.admin.deleteUser(player.id));
  ok(await supabase.auth.signOut());
  const playerSession = ok(await supabase.auth.signInWithPassword({ email: playerEmail, password })).session;
  assert.equal(ok(await supabase.auth.getSession()).session.user.id, player.id);
  assert.equal(await readProfile(), null);
  assert.ok((await api("/users", { method: "POST", body: { username: "Unauthorized" } })).ok === false);

  const secondUser = ok(await admin.auth.admin.createUser({
    email: secondEmail, password, email_confirm: true, user_metadata: { username: `Second ${run}` },
  })).user;
  cleanup.push(() => admin.auth.admin.deleteUser(secondUser.id));
  const second = scopedClient(campaignId);
  ok(await second.auth.signInWithPassword({ email: secondEmail, password }));
  for (const username of [`Player ${run}`, `Second ${run}`]) {
    ok(await dmClient.rpc("manage_campaign", { action: "invite", payload: { username } }));
  }
  const profile = await readProfile();
  assert.equal(profile.username, `Player ${run}`);
  assert.equal(profile.is_admin, false);
  assert.equal(profile.permissions.find(({ page_key }) => page_key === "admin").permission_level, "none");
  assert.ok((await supabase.from("profiles").update({ is_admin: true }).eq("id", player.id)).error);
  assert.ok((await supabase.from("page_permissions").update({ permission_level: "admin" })
    .eq("user_id", player.id).select()).error);
  ok(await dmClient.rpc("manage_campaign", { action: "permission",
    payload: { userId: player.id, pageKey: "tracker", permission_level: "edit" } }));
  assert.ok((await dmClient.rpc("manage_campaign", { action: "permission",
    payload: { userId: dm.id, pageKey: "admin", permission_level: "none" } })).error);

  const outside = scopedClient(otherCampaignId);
  ok(await outside.auth.setSession(playerSession));
  assert.deepEqual(ok(await outside.from("campaigns").select("id").eq("id", otherCampaignId)), []);
  assert.ok((await outside.rpc("manage_campaign", { action: "roster" })).error);

  const globalOther = scopedClient(otherSlug);
  ok(await globalOther.auth.setSession(dmSession));
  const invitations = (client, action, max_uses = null) =>
    client.rpc("manage_campaign_invitation", { action, max_uses });
  const redeem = (client, token) => client.rpc("claim_campaign_invitation", { token });
  const linkToken = ok(await invitations(globalOther, "issue"));
  assert.equal(ok(await outsider.rpc("check_campaign_invitation", { token: linkToken })), true);
  assert.equal(ok(await outsider.rpc("check_campaign_invitation", { token: otherSlug })), false);
  assert.ok((await redeem(outsider, linkToken)).error);
  assert.ok((await invitations(supabase, "issue")).error);
  assert.equal(ok(await redeem(supabase, "invalid")), null);

  const linkAccount = scopedClient(otherSlug);
  const linkEmail = `link-${run}@example.com`;
  const linkUser = ok(await linkAccount.auth.signUp({
    email: linkEmail, password,
    options: { data: { username: `Link ${run}`, campaign_invite: linkToken, campaign_slug: `campaign-${run}`, is_director: true, is_admin: true } },
  })).user;
  cleanup.push(() => admin.auth.admin.deleteUser(linkUser.id));
  ok(await linkAccount.auth.signInWithPassword({ email: linkEmail, password }));
  const linkDirectory = ok(await linkAccount.rpc("manage_campaign", { action: "directory" }));
  assert.deepEqual(linkDirectory.campaigns.map(({ id }) => id), [otherCampaignId]);
  assert.equal(linkDirectory.is_superadmin, false);
  assert.equal(ok(await linkAccount.rpc("manage_campaign", { action: "self" })).is_admin, false);
  assert.ok((await linkAccount.rpc("manage_campaign", {
    action: "create", payload: { name: "Unauthorized" },
  })).error);
  assert.ok((await linkAccount.rpc("manage_campaign", {
    action: "director", payload: { userId: linkUser.id, director: true },
  })).error);
  ok(await linkAccount.auth.updateUser({ data: { campaign_slug: `campaign-${run}` } }));
  assert.deepEqual(ok(await linkAccount.rpc("manage_campaign", { action: "directory" }))
    .campaigns.map(({ id }) => id), [otherCampaignId]);

  const confirmedMember = ok(await admin.from("campaign_members").select("is_director")
    .eq("campaign_id", otherCampaignId).eq("user_id", linkUser.id).single());
  assert.equal(confirmedMember.is_director, false);
  const permissions = ok(await admin.from("page_permissions").select("page_key,permission_level")
    .eq("campaign_id", otherCampaignId).eq("user_id", linkUser.id));
  assert.deepEqual(Object.fromEntries(permissions.map((row) => [row.page_key,row.permission_level])),
    { tracker: "view", characters: "edit", bestiary: "view", organizations: "view", npcs: "view", admin: "none" });
  assert.deepEqual(ok(await linkAccount.from("campaigns").select("id")), [{ id: otherCampaignId }]);
  assert.ok((await linkAccount.from("campaign_members").update({ is_director: true }).eq("user_id",linkUser.id)).error);
  assert.equal(ok(await redeem(linkAccount,linkToken)),otherSlug);
  assert.equal(ok(await redeem(linkAccount,linkToken)),otherSlug);

  // Generate a real Auth confirmation link without sending email to an external address.
  const delayedEmail = `confirm-${run}@example.com`;
  const delayed = ok(await admin.auth.admin.generateLink({
    type: "signup", email: delayedEmail, password,
    options: { data: { username: `Delayed ${run}`, campaign_invite: linkToken },
      redirectTo: "http://localhost/dnd-campaing-tracker/" },
  }));
  cleanup.push(() => admin.auth.admin.deleteUser(delayed.user.id));
  assert.ok(!delayed.user.email_confirmed_at);
  assert.deepEqual(ok(await admin.from("campaign_members").select("user_id").eq("user_id",delayed.user.id)),[]);
  const callback = scopedClient(otherSlug);
  ok(await callback.auth.verifyOtp({ token_hash: delayed.properties.hashed_token, type: "signup" }));
  assert.equal(ok(await callback.rpc("manage_campaign",{ action: "self" })).is_admin,false);
  assert.equal(ok(await admin.from("campaign_members").select("is_director").eq("user_id",delayed.user.id).single()).is_director,false);
  assert.equal(ok(await redeem(callback,linkToken)),otherSlug);
  assert.equal(ok(await admin.from("page_permissions").select("page_key").eq("user_id",delayed.user.id)).length,6);

  const singleUse = ok(await invitations(globalOther,"issue",1));
  assert.equal(ok(await outsider.rpc("check_campaign_invitation",{ token: linkToken })),false);
  const simultaneous = (await Promise.all([redeem(supabase,singleUse),redeem(second,singleUse)])).map(ok);
  assert.deepEqual(simultaneous.map(Boolean).sort(),[false,true]);
  const joined = simultaneous[0] ? supabase : second;
  assert.equal(ok(await redeem(joined,singleUse)),otherSlug);
  assert.equal(ok(await outsider.rpc("check_campaign_invitation",{ token: singleUse })),false);
  const joinedDirectory = ok(await joined.rpc("manage_campaign",{ action:"directory" }));
  assert.deepEqual(joinedDirectory.campaigns.map(({ id }) => id).sort(),[campaignId,otherCampaignId].sort());

  const revoked = ok(await invitations(globalOther,"issue"));
  const pendingRevocation = ok(await admin.auth.admin.generateLink({
    type: "signup", email: `revoked-${run}@example.com`, password,
    options: { data: { username: `Revoked ${run}`, campaign_invite: revoked } },
  }));
  cleanup.push(() => admin.auth.admin.deleteUser(pendingRevocation.user.id));
  ok(await invitations(globalOther,"revoke"));
  assert.equal(ok(await redeem(simultaneous[0] ? second : supabase,revoked)),null);
  const revokedCallback = scopedClient(otherSlug);
  ok(await revokedCallback.auth.verifyOtp({ token_hash: pendingRevocation.properties.hashed_token, type: "signup" }));
  assert.deepEqual(ok(await admin.from("campaign_members").select("user_id").eq("user_id",pendingRevocation.user.id)),[]);
  assert.equal(ok(await redeem(revokedCallback,revoked)),null);

  ok(await globalOther.rpc("manage_campaign", { action: "director", payload: { userId: linkUser.id, director: true } }));
  assert.equal(ok(await redeem(linkAccount,linkToken)),otherSlug);
  assert.equal(ok(await linkAccount.rpc("manage_campaign", { action: "self" })).is_admin, true);
  assert.ok((await linkAccount.rpc("manage_campaign", {
    action: "director", payload: { userId: dm.id, director: false },
  })).error);
  assert.deepEqual(ok(await linkAccount.from("campaigns").select("id").eq("id", campaignId)), []);

  const newSlug = `updated-${run}`;
  ok(await linkAccount.from("campaigns").update({ slug: newSlug }).eq("id", otherCampaignId).select().single());
  assert.ok((await dmClient.from("campaigns").update({ slug: otherSlug }).eq("id", campaignId)).error);
  assert.ok((await outsider.auth.signUp({
    email: `retired-${run}@example.com`, password,
    options: { data: { username: `Retired ${run}`, campaign_slug: otherSlug } },
  })).error);

  // Global access must not depend on a row in the campaign roster.
  ok(await admin.from("campaign_members").delete().eq("campaign_id", otherCampaignId).eq("user_id", dm.id));
  const renamedScope = scopedClient(newSlug);
  ok(await renamedScope.auth.setSession(dmSession));
  const globalProfile = ok(await renamedScope.rpc("manage_campaign", { action: "self" }));
  assert.equal(globalProfile.is_superadmin, true);
  assert.ok(ok(await renamedScope.rpc("manage_campaign", { action: "roster" })).some(({ id }) => id === linkUser.id));
  ok(await renamedScope.rpc("manage_campaign", { action: "director", payload: { userId: linkUser.id, director: false } }));

  const name = `Torch ${run}`;
  const resource = await request(api, "/resources", "POST", { name, quantity: 1 });
  cleanup.push(() => admin.from("resources").delete().eq("id", resource.id));
  await request(api, `/resources/${resource.id}`, "PUT", { name, quantity: 2 });
  assert.equal((await request(api, "/resources")).find(({ id }) => id === resource.id).quantity, 2);
  assert.deepEqual(ok(await second.from("resources").delete().eq("id", resource.id).select()), []);
  assert.ok((await outsider.from("resources").select()).error);

  const character = await request(api, "/characters", "POST", { name: `Adventurer ${run}` });
  assert.equal(character.emoji, "");
  const profilePath = `/characters/${character.id}`;
  await request(api, profilePath, "PUT", { emoji: "🐉", background: "From the mountains", equipment: "Longbow" });
  const expanded = (await request(api, "/characters")).find((row) => row.id === character.id);
  assert.equal(expanded.emoji, "🐉");
  assert.equal(expanded.background, "From the mountains");
  assert.equal(expanded.equipment, "Longbow");
  const companion = ok(await second.rpc("list_character_companions").eq("id", character.id).single());
  assert.equal(companion.name, character.name);
  assert.equal(companion.emoji, "🐉");
  assert.equal(companion.owner_name, `Player ${run}`);
  assert.equal(companion.equipment, undefined);
  assert.ok((await outsider.rpc("list_character_companions")).error);
  const privacyDraft = { name: `Renamed ${run}`, level: 4, emoji: "🐉", equipment: "Longbow", background: "Secret origin", private_fields: ["background"] };
  await request(api, profilePath, "PUT", privacyDraft);
  const ownPrivate = (await request(api, "/characters")).find((row) => row.id === character.id);
  assert.equal(ownPrivate.background, "Secret origin");
  assert.equal(ownPrivate.name, `Renamed ${run}`);
  assert.equal(ownPrivate.level, 4);
  assert.ok((await second.rpc("save_character_profile", { target_id: character.id, draft: privacyDraft })).error);
  assert.deepEqual(ownPrivate.private_fields, ["background"]);
  const shared = ok(await second.rpc("list_shared_character_sheets")
    .eq("id", character.id).single());
  assert.equal(shared.background, "");
  assert.equal(shared.equipment, "Longbow");
  assert.deepEqual(ok(await dmClient.from("character_private_fields").select().eq("character_id", character.id)), []);
  assert.equal(ok(await dmClient.from("characters").select("background")
    .eq("id", character.id).single()).background, "");
  await request(api, profilePath, "PUT", { ...privacyDraft, private_fields: [] });
  assert.equal(ok(await second.rpc("list_shared_character_sheets")
    .eq("id", character.id).single()).background, "Secret origin");

  const galleryPath = `${profilePath}/gallery`;
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==", "base64");
  const uploadedPortrait = await request(api, `${profilePath}/image`, "POST", formFile("portrait.png", "image/png", png));
  const uploadedSheet = await request(api, `${profilePath}/upload-sheet`, "POST", formFile("private.png", "image/png", png));
  cleanup.push(() => admin.storage.from("campaign-files").remove([uploadedPortrait.image_path, uploadedSheet.sheet_file_path]));
  assert.equal(ok(await second.rpc("shared_character_portraits").eq("id", character.id).single()).image_path, uploadedPortrait.image_path);
  assert.ok(ok(await second.storage.from("campaign-files").createSignedUrl(uploadedPortrait.image_path, 60)).signedUrl);
  assert.ok((await second.storage.from("campaign-files").createSignedUrl(uploadedSheet.sheet_file_path, 60)).error);
  assert.ok((await dmClient.storage.from("campaign-files").createSignedUrl(uploadedSheet.sheet_file_path, 60)).error);
  const image = await request(api, galleryPath, "POST", formFile("gallery.png", "image/png", png, false));
  const galleryRow = ok(await supabase.from("character_gallery").select("object_path").eq("id", image.id).single());
  cleanup.push(() => admin.storage.from("character-gallery").remove([galleryRow.object_path]));
  const gallery = await request(api, galleryPath);
  assert.equal(gallery.length, 1);
  assert.equal(gallery[0].shared, false);
  assert.deepEqual(ok(await second.from("character_gallery").select("id").eq("id", image.id)), []);
  assert.ok((await second.storage.from("character-gallery").createSignedUrl(galleryRow.object_path, 60)).error);
  await request(api, `${galleryPath}/${image.id}`, "PUT", { shared: true });
  const onlyOther = scopedClient(otherCampaignId);
  const onlyOtherEmail = `isolated-${run}@example.com`;
  const onlyOtherUser = ok(await admin.auth.admin.createUser({
    email: onlyOtherEmail, password, email_confirm: true, user_metadata: { username: `Isolated ${run}` },
  })).user;
  cleanup.push(() => admin.auth.admin.deleteUser(onlyOtherUser.id));
  ok(await onlyOther.auth.signInWithPassword({ email: onlyOtherEmail, password }));
  const otherDm = scopedClient(otherCampaignId);
  ok(await otherDm.auth.setSession(dmSession));
  ok(await otherDm.rpc("manage_campaign", { action: "invite", payload: { username: `Isolated ${run}` } }));
  assert.deepEqual(ok(await onlyOther.from("characters").select("id")), []);
  assert.deepEqual(ok(await onlyOther.rpc("list_shared_character_sheets")), []);
  assert.ok((await onlyOther.storage.from("character-gallery").createSignedUrl(galleryRow.object_path, 60)).error);

  assert.equal((await fetch(gallery[0].url)).status, 200);
  assert.ok((await onlyOther.storage.from("campaign-files").createSignedUrl(uploadedPortrait.image_path, 60)).error);
  assert.equal(ok(await second.from("character_gallery").select("id").eq("id", image.id).single()).id, image.id);
  const companionImage = ok(await second.storage.from("character-gallery").createSignedUrl(galleryRow.object_path, 60));
  assert.equal((await fetch(companionImage.signedUrl)).status, 200);
  assert.deepEqual(ok(await second.from("character_gallery").delete().eq("id", image.id).select()), []);
  assert.deepEqual(ok(await second.from("character_gallery").update({ shared:false }).eq("id",image.id).select()), []);
  await request(api, `${galleryPath}/${image.id}`, "PUT", { shared: false });
  assert.ok((await second.storage.from("character-gallery").createSignedUrl(galleryRow.object_path, 60)).error);
  assert.equal(ok(await dmClient.from("character_gallery").select("id").eq("id", image.id).single()).id, image.id);
  const dmImage = ok(await dmClient.storage.from("character-gallery").createSignedUrl(galleryRow.object_path, 60));
  assert.equal((await fetch(dmImage.signedUrl)).status, 200);
  const dmGalleryPath = `${player.id}/${character.id}/${randomUUID()}.png`;
  ok(await dmClient.storage.from("character-gallery").upload(dmGalleryPath, png, { contentType: "image/png" }));
  const dmGalleryRow = ok(await dmClient.from("character_gallery").insert({ character_id: character.id, object_path: dmGalleryPath }).select("id").single());
  ok(await dmClient.from("character_gallery").delete().eq("id",dmGalleryRow.id).select("id").single());
  ok(await dmClient.storage.from("character-gallery").remove([dmGalleryPath]));
  await request(api, `${galleryPath}/${image.id}`, "DELETE");
  assert.deepEqual(await request(api, galleryPath), []);
  assert.ok((await admin.storage.from("character-gallery").download(galleryRow.object_path)).error);

  const itemPath = `/characters/${character.id}/inventory`;
  const diaryPath = `/characters/${character.id}/diary`;
  const item = await request(api, itemPath, "POST", { item_name: "Rope" });
  const ownItem = ok(await supabase.from("character_inventory").update({ item_name: "Rations", quantity: 3 }).eq("id",item.id).select().single());
  assert.equal(ownItem.quantity, 3);
  assert.deepEqual(ok(await second.from("character_inventory").update({ quantity: 10 }).eq("id",item.id).select()), []);
  assert.deepEqual(ok(await second.from("character_inventory").delete().eq("id",item.id).select()), []);
  for (const client of [second,onlyOther,dmClient]) {
    assert.ok((await client.rpc("adjust_personal_coin", { target: character.id, coin: "gp", amount: 2 })).error);
  }
  ok(await supabase.rpc("adjust_personal_coin", { target: character.id, coin: "gp", amount: 10 }));
  ok(await supabase.rpc("adjust_personal_coin", { target: character.id, coin: "gp", amount: -2 }));
  assert.ok((await supabase.rpc("adjust_personal_coin", { target: character.id, coin: "gp", amount: -10 })).error);
  assert.equal(ok(await supabase.from("treasury_wallet").select("balance").eq("character_id",character.id).eq("denomination","gp").single()).balance, 8);

  const personalImagePath = `personal/${campaignId}/${item.id}/${randomUUID()}.png`;
  ok(await supabase.storage.from("inventory-artwork").upload(personalImagePath, png, { contentType:"image/png" }));
  cleanup.push(() => admin.storage.from("inventory-artwork").remove([personalImagePath]));
  ok(await supabase.rpc("set_personal_artwork", { item: item.id, path: personalImagePath, previous_path: null }));
  assert.ok(ok(await supabase.storage.from("inventory-artwork").createSignedUrl(personalImagePath, 60)).signedUrl);
  assert.ok((await second.storage.from("inventory-artwork").createSignedUrl(personalImagePath, 60)).error);
  assert.ok((await second.rpc("set_personal_artwork", { item: item.id, path: null, previous_path: personalImagePath })).error);
  ok(await supabase.rpc("set_personal_artwork", { item: item.id, path: null, previous_path: personalImagePath }));

  await request(api, diaryPath, "POST", { title: "Session 1", content: "Found a cave" });
  assert.equal((await request(api, itemPath))[0].id, item.id);
  assert.equal((await request(api, diaryPath))[0].content, "Found a cave");
  const visibleCharacter = ok(await dmClient.from("characters").select("id,owner:profiles(username)")
    .eq("id", character.id).single());
  assert.equal(visibleCharacter.owner.username, `Player ${run}`);
  assert.equal(ok(await dmClient.from("character_diary").select("content")
    .eq("character_id", character.id).single()).content, "Found a cave");
  assert.deepEqual(ok(await dmClient.from("characters").update({ name: "Unauthorized" })
    .eq("id", character.id).select()), []);
  assert.ok((await dmClient.from("character_diary").insert({
    character_id: character.id, title: "Unauthorized", content: "Unauthorized",
  })).error);
  assert.deepEqual(ok(await dmClient.from("character_inventory").select().eq("id", item.id)), []);
  assert.deepEqual(ok(await second.from("characters").select().eq("id", character.id)), []);
  assert.deepEqual(ok(await second.from("character_diary").select().eq("character_id", character.id)), []);
  assert.deepEqual(ok(await second.from("character_inventory").select().eq("id", item.id)), []);
  assert.ok((await second.from("character_inventory").insert({ item_name: "Unauthorized", character_id: character.id })).error);
  assert.ok((await supabase.from("characters").update({ user_id: secondUser.id }).eq("id", character.id)).error);

  // The same browser-facing service used by App uploads, signs and removes these files.
  const sheet = formFile("sheet.pdf", "application/pdf", "%PDF-1.4\nCampaign integration test");
  await request(api, `/characters/${character.id}/upload-sheet`, "POST", sheet);
  const row = ok(await supabase.from("characters").select("sheet_file_path").eq("id", character.id).single());
  cleanup.push(() => admin.storage.from("campaign-files").remove([row.sheet_file_path]));
  const signed = (await request(api, "/characters")).find(({ id }) => id === character.id).sheet_file_path;
  const download = await fetch(signed);
  assert.equal(download.status, 200);
  assert.match(await download.text(), /^%PDF-1\.4/);
  assert.ok((await second.storage.from("campaign-files").createSignedUrl(row.sheet_file_path, 60)).error);
  assert.ok((await outsider.storage.from("campaign-files").createSignedUrl(row.sheet_file_path, 60)).error);
  await supabase.storage.from("campaign-files").remove([row.sheet_file_path]);
  assert.ok(ok(await supabase.storage.from("campaign-files").download(row.sheet_file_path)).size);

  // Drive the deployed entry points with a normal owner, a fellow player and a DM.
  const browserServer = await createServer({ server: { host: "127.0.0.1", port: 5189, strictPort: true } });
  await browserServer.listen();
  const browser = await chromium.launch({ executablePath: process.env.TRACKER_TEST_CHROMIUM || undefined });
  try {
    const screenshotDir = process.env.TRACKER_CHARACTER_CAPTURE_DIR;
    if (screenshotDir) await mkdir(screenshotDir, { recursive: true });
    const capture = async (page, name) => {
      if (screenshotDir) await page.screenshot({ path: join(screenshotDir, name + ".jpg"), type: "jpeg", quality: 86 });
    };
    const coverPath = `${campaignId}/cover/${randomUUID()}.png`;
    const emblemPath = `${campaignId}/emblem/${randomUUID()}.png`;
    const captureCover = process.env.TRACKER_CHARACTER_CAPTURE_COVER;
    const capturePortrait = process.env.TRACKER_CHARACTER_CAPTURE_PORTRAIT;
    const captureItem = process.env.TRACKER_CHARACTER_CAPTURE_ITEM;
    for (const [path,file] of [[coverPath,captureCover], [emblemPath,captureItem]]) {
      ok(await dmClient.storage.from("campaign-art").upload(path, file ? await readFile(file) : png, { contentType: "image/png" }));
    }
    cleanup.push(() => admin.storage.from("campaign-art").remove([coverPath, emblemPath]));
    ok(await dmClient.from("campaigns").update({
      name: "Tiranía de los dragones", description: "Una campaña en la Costa de la Espada",
      accent: "#b99759", cover_path: coverPath, emblem_path: emblemPath,
    }).eq("id", campaignId).select("id").single());
    ok(await otherDm.from("campaigns").update({ theme: "dark" }).eq("id", otherCampaignId).select("id").single());
    ok(await otherDm.rpc("manage_campaign", { action: "invite", payload: { username: `Player ${run}` } }));
    const visualFile = capturePortrait ? await readFile(capturePortrait) : png;
    await request(api, `${profilePath}/image`, "POST", formFile("portrait.png","image/png",visualFile));
    for (const picture of [visualFile, captureCover ? await readFile(captureCover) : png]) {
      await request(api, galleryPath, "POST", formFile("gallery.png", "image/png", picture, true));
    }
    await request(api, profilePath, "PUT", {
      ...privacyDraft, name: "Elara Miraluz", race: "Semielfa", character_class: "Exploradora",
      appearance: "Una capa verde, un broche de plata y una brújula de cobre.",
      abilities: "Rastreadora. Experta en supervivencia y tiro con arco.",
      background: "Creció cerca de Greenest.", private_fields: ["background"],
    });

    async function login(email, viewport, origin, pageHash = "/characters") {
      const page = await browser.newPage({ locale: "es-ES", viewport });
      const location = new URL(browserServer.config.base, origin ?? "http://127.0.0.1:5189");
      location.searchParams.set("campaign", campaignId);
      location.hash = pageHash;
      await page.goto(location.href);
      await page.getByPlaceholder("Correo", { exact: false }).fill(email);
      await page.locator('input[type="password"]').fill(password);
      await page.locator('button[type="submit"]').click();
      return page;
    }

    if (process.env.TRACKER_CHARACTER_CAPTURE_BASELINE) {
      const baseline = await login(playerEmail, { width: 1360, height: 950 }, process.env.TRACKER_CHARACTER_CAPTURE_BASELINE);
      await baseline.getByText("Elara Miraluz", { exact: true }).waitFor();
      await baseline.locator(".character-roster-item").filter({ hasText: "Elara Miraluz" }).getByRole("button", { name: "Ver", exact: true }).click();
      await baseline.locator(".character-profile-name").waitFor();
      await capture(baseline, "antes-jugador-ficha");
      await baseline.close();
    }
    const owner = await login(playerEmail, { width: 1360, height: 950 });
    const identity = owner.locator(".campaign-identity-title");
    await identity.filter({ hasText: "Tiranía de los dragones" }).waitFor();
    await owner.waitForFunction(() => [...document.querySelectorAll(".app-identity-cover, .app-identity img")].length === 2
      && [...document.querySelectorAll(".app-identity-cover, .app-identity img")].every((img) => img.complete && img.naturalWidth > 0));
    const openOwnerSheet = () => owner.locator(".character-roster-item").filter({ hasText: "Elara Miraluz" })
      .getByRole("button", { name: "Ver", exact: true }).click();
    await openOwnerSheet();
    await capture(owner, "jugador-ficha");
    await owner.getByRole("button", { name: "Editar ficha", exact: true }).click();
    const editor = owner.getByRole("dialog");
    await editor.getByLabel("Nivel", { exact: true }).fill("5");
    await capture(owner, "jugador-edicion");
    await editor.getByRole("button", { name: "Guardar", exact: true }).click();
    await editor.waitFor({ state: "hidden" });
    await owner.reload();
    await openOwnerSheet();
    assert.match(await owner.locator(".character-profile-stats").innerText(), /5/);
    await owner.getByRole("button", { name: "Inventario", exact: true }).last().click();
    await owner.getByRole("button", { name: "Añadir objeto", exact: true }).click();
    await owner.getByRole("dialog").getByLabel("Nombre", { exact: true }).fill("Poción de curación");
    await owner.getByRole("dialog").getByRole("button", { name: "Guardar objeto" }).click();
    const potion = owner.locator(".personal-inventory li").filter({ hasText: "Poción de curación" });
    await potion.getByRole("button", { name: "Editar objeto" }).click();
    await owner.getByRole("dialog").getByLabel("Cantidad").fill("2");
    await owner.getByRole("dialog").getByRole("button", { name: "Guardar objeto" }).click();
    await potion.getByText(/× 2/).waitFor();
    await potion.getByRole("button", { name: "Imagen del objeto" }).click();
    await owner.getByRole("dialog").getByLabel("Elegir imagen").setInputFiles({ name: "pocion.png", mimeType: "image/png", buffer: captureItem ? await readFile(captureItem) : png });
    await owner.getByRole("dialog").getByRole("button", { name: "Guardar imagen" }).click();
    await owner.getByRole("dialog").waitFor({ state: "hidden" });
    await owner.getByRole("button", { name: "Ajustar monedas" }).click();
    const coins = owner.getByRole("dialog");
    await coins.getByLabel("Cantidad").fill("4");
    await coins.getByRole("button", { name: "Guardar ajuste" }).click();
    await coins.waitFor({ state: "hidden" });
    await capture(owner, "jugador-inventario");
    owner.once("dialog", (dialog) => dialog.accept());
    await potion.getByRole("button", { name: "Eliminar", exact: true }).click();
    await potion.waitFor({ state: "hidden" });

    const companion = await login(secondEmail, { width: 390, height: 844 });
    await companion.getByRole("button", { name: "Ver · Elara Miraluz", exact: true }).click();
    assert.equal(await companion.getByRole("button", { name: "Editar ficha", exact: true }).count(), 0);
    assert.equal(await companion.getByText("Creció cerca de Greenest.").count(), 0);
    await companion.getByRole("button", { name: "Imágenes", exact: true }).click();
    const pictures = companion.locator(".character-gallery-image");
    await pictures.first().click();
    const viewer = companion.getByRole("dialog");
    await viewer.getByRole("button", { name: "Imagen siguiente" }).click();
    await viewer.getByText("2 / 2").waitFor();
    await companion.keyboard.press("ArrowLeft");
    await viewer.getByText("1 / 2").waitFor();
    await companion.keyboard.press("ArrowRight");
    await viewer.getByText("2 / 2").waitFor();
    await capture(companion, "companero-galeria-movil");
    await companion.keyboard.press("Escape");
    await viewer.waitFor({ state: "hidden" });
    assert.equal(await companion.locator(".character-gallery-upload").count(), 0);
    assert.ok(await companion.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    await owner.locator(".campaign-picker select").selectOption(newSlug);
    await identity.filter({ hasText: `Other ${run}` }).waitFor();
    assert.equal(await owner.locator(".app-identity-cover").count(), 0);
    await owner.locator('.app-shell[data-theme="dark"]').waitFor();
    await capture(owner, "jugador-campana-sin-portada-oscura");
    await owner.reload();
    await identity.filter({ hasText: `Other ${run}` }).waitFor();
    const directorPage = await login(adminEmail, { width: 1360, height: 950 }, undefined, "/admin");
    const settings = directorPage.locator(".campaign-settings-form");
    await settings.waitFor();
    await capture(directorPage, "director-apariencia");
    await settings.locator("textarea").fill("La campaña continúa en Greenest");
    await settings.getByRole("button", { name: "Guardar", exact: true }).click();
    await directorPage.locator(".app-identity").getByText("La campaña continúa en Greenest").waitFor();
    assert.equal(ok(await dmClient.from("campaigns").select("description").eq("id", campaignId).single()).description,
      "La campaña continúa en Greenest");

    const externalPage = await login(onlyOtherEmail, { width: 390, height: 844 });
    await externalPage.locator(".campaign-identity-title").filter({ hasText: `Other ${run}` }).waitFor();
    assert.equal(await externalPage.getByText("Elara Miraluz").count(), 0);

    ok(await admin.from("page_permissions").update({ permission_level: "none" })
      .match({ campaign_id: campaignId, user_id: player.id, page_key: "tracker" }));
    try {
      const mobile = await login(playerEmail, { width: 390, height: 844 }, undefined, "/inventory");
      await mobile.getByRole("heading", { name: "Monedero personal" }).waitFor();
      assert.equal(await mobile.getByRole("button", { name: "Grupal", exact: true }).count(), 0);
      assert.ok(await mobile.getByRole("button", { name: "Añadir objeto" }).isVisible());
      assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await capture(mobile, "jugador-inventario-movil");
    } finally {
      ok(await admin.from("page_permissions").update({ permission_level: "edit" })
        .match({ campaign_id: campaignId, user_id: player.id, page_key: "tracker" }));
    }
  } finally {
    await browser.close();
    await browserServer.close();
  }

  await request(api, `/inventory/${item.id}`, "DELETE");
  assert.deepEqual(await request(api, itemPath), []);
  await request(api, `/characters/${character.id}`, "DELETE");
  assert.ok((await admin.storage.from("campaign-files").download(row.sheet_file_path)).error);
  assert.deepEqual(ok(await supabase.from("character_diary").select().eq("character_id", character.id)), []);
  await request(api, `/resources/${resource.id}`, "DELETE");
  assert.equal((await request(api, "/resources")).find(({ id }) => id === resource.id), undefined);
  ok(await supabase.auth.signOut());
  assert.equal(ok(await supabase.auth.getSession()).session, null);

  console.log("Passed local Auth, campaign memberships, RLS, CRUD and private Storage checks.");
} finally {
  for (const remove of cleanup.reverse()) await remove();
  delete globalThis.location;
  await vite.close();
}
