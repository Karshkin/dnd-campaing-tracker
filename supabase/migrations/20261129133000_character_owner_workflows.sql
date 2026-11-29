-- Extend only the existing owner update policy. Group rights and private fields stay scoped.
grant update (item_name, quantity, description) on public.character_inventory to authenticated;

create function campaign_private.character_gallery_parent(target integer)
returns uuid language sql stable security definer set search_path = ''
as $$
  select ch.user_id from public.characters ch
  where ch.id = target and ch.campaign_id = campaign_private.selected_campaign()
    and campaign_private.permitted_in(ch.campaign_id,'characters',1)
$$;
revoke all on function campaign_private.character_gallery_parent(integer) from public,anon,authenticated;
grant execute on function campaign_private.character_gallery_parent(integer) to authenticated;

-- Legacy gallery entries were only visible to the owner and authorized directors.
alter table public.character_gallery add column shared boolean not null default false;
grant insert(shared), update(shared) on public.character_gallery to authenticated;
create policy gallery_campaign_read on public.character_gallery for select to authenticated
using (shared and campaign_private.character_gallery_parent(character_id) is not null);
create policy gallery_manage_visibility on public.character_gallery for update to authenticated
using (
  campaign_private.is_campaign_director(campaign_id) or (
    campaign_private.permitted_in(campaign_id,'characters',2)
    and campaign_private.character_gallery_parent(character_id) = auth.uid()
  )
)
with check (
  campaign_private.is_campaign_director(campaign_id) or (
    campaign_private.permitted_in(campaign_id,'characters',2)
    and campaign_private.character_gallery_parent(character_id) = auth.uid()
  )
);

create policy gallery_director_insert on public.character_gallery for insert to authenticated
with check (
  campaign_private.is_campaign_director(campaign_id)
  and object_path ~ ('^' || campaign_private.character_gallery_parent(character_id)::text || '/' ||
    character_id::text || '/[0-9a-f-]{36}\.(png|jpe?g|webp|gif|avif|bmp|tiff?)$')
);

create policy gallery_director_delete on public.character_gallery for delete to authenticated
using (campaign_private.is_campaign_director(campaign_id));

-- Publish only a portrait reference alongside the existing shared sheet RPC.
create function campaign_private.shared_character_portraits()
returns table (id integer, image_path text)
language sql stable security definer set search_path = ''
as $$
  select ch.id,ch.image_path from public.characters ch
  where ch.campaign_id = campaign_private.selected_campaign()
    and campaign_private.permitted_in(ch.campaign_id,'characters',1)
    and ch.image_path is not null
$$;
revoke all on function campaign_private.shared_character_portraits() from public,anon,authenticated;
grant execute on function campaign_private.shared_character_portraits() to authenticated;
create function public.shared_character_portraits()
returns table (id integer, image_path text)
language sql stable security invoker set search_path = ''
as $$ select * from campaign_private.shared_character_portraits() $$;
revoke all on function public.shared_character_portraits() from public,anon,authenticated;
grant execute on function public.shared_character_portraits() to authenticated;

create function campaign_private.adjust_personal_coin(target integer, coin public.coin_denomination, amount bigint)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  campaign uuid := campaign_private.selected_campaign();
begin
  if auth.uid() is null or not campaign_private.permitted_in(campaign,'characters',2) or not exists (
    select 1 from public.characters where id=target and campaign_id=campaign and user_id=auth.uid()
  ) then raise exception 'Character inventory is not editable' using errcode='42501'; end if;
  if amount is null or amount = 0 or amount not between -1000000000 and 1000000000 or coin is null then
    raise exception 'Invalid coin adjustment' using errcode='22023';
  end if;
  perform campaign_private.change_wallet(campaign,null,target,coin,amount);
end;
$$;
revoke all on function campaign_private.adjust_personal_coin(integer,public.coin_denomination,bigint) from public,anon,authenticated;
grant execute on function campaign_private.adjust_personal_coin(integer,public.coin_denomination,bigint) to authenticated;
create function public.adjust_personal_coin(target integer, coin public.coin_denomination, amount bigint)
returns void language sql security invoker set search_path = ''
as $$ select campaign_private.adjust_personal_coin(target,coin,amount) $$;
revoke all on function public.adjust_personal_coin(integer,public.coin_denomination,bigint) from public,anon,authenticated;
grant execute on function public.adjust_personal_coin(integer,public.coin_denomination,bigint) to authenticated;

-- Personal uploads use a separate namespace. Once transferred to a group, the
-- existing reference-based read policy grants access to the new inventory.
create function campaign_private.personal_artwork_write(path text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from public.character_inventory i
    join public.characters ch on (ch.campaign_id,ch.id)=(i.campaign_id,i.character_id)
    where ch.user_id=auth.uid() and campaign_private.permitted_in(i.campaign_id,'characters',2)
      and path ~ ('^personal/' || i.campaign_id::text || '/' || i.id::text || '/[0-9a-f-]{36}\.(png|jpg|webp|gif|avif)$')
  )
$$;
revoke all on function campaign_private.personal_artwork_write(text) from public,anon,authenticated;
grant execute on function campaign_private.personal_artwork_write(text) to authenticated;
alter policy inventory_artwork_upload on storage.objects
with check (bucket_id='inventory-artwork' and (campaign_private.inventory_artwork_write(name) or campaign_private.personal_artwork_write(name)));
alter policy guard_inventory_artwork_upload on storage.objects
with check (bucket_id <> 'inventory-artwork' or campaign_private.inventory_artwork_write(name) or campaign_private.personal_artwork_write(name));

create function campaign_private.set_personal_artwork(item integer, path text, previous_path text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  campaign uuid := campaign_private.selected_campaign();
begin
  if auth.uid() is null or not campaign_private.permitted_in(campaign,'characters',2) then
    raise exception 'Character inventory is not editable' using errcode='42501';
  end if;
  if path is not null and not (
    path ~ ('^personal/' || campaign::text || '/' || item::text || '/[0-9a-f-]{36}\.(png|jpg|webp|gif|avif)$')
    and exists (select 1 from storage.objects where bucket_id='inventory-artwork' and name=path)
    and campaign_private.personal_artwork_write(path)
  ) then raise exception 'Invalid inventory image' using errcode='22023'; end if;
  update public.character_inventory i set artwork_path=path
  from public.characters ch
  where (ch.campaign_id,ch.id)=(i.campaign_id,i.character_id) and ch.user_id=auth.uid()
    and i.campaign_id=campaign and i.id=item and i.artwork_path is not distinct from previous_path;
  if not found then raise exception 'Item unavailable or image changed' using errcode='42501'; end if;
end;
$$;
revoke all on function campaign_private.set_personal_artwork(integer,text,text) from public,anon,authenticated;
grant execute on function campaign_private.set_personal_artwork(integer,text,text) to authenticated;
create function public.set_personal_artwork(item integer, path text, previous_path text)
returns void language sql security invoker set search_path = ''
as $$ select campaign_private.set_personal_artwork(item,path,previous_path) $$;
revoke all on function public.set_personal_artwork(integer,text,text) from public,anon,authenticated;
grant execute on function public.set_personal_artwork(integer,text,text) to authenticated;

create or replace function public.save_character_profile(target_id integer, draft jsonb)
returns public.characters
language plpgsql security invoker set search_path = ''
as $$
declare
  profile public.characters;
  private_values jsonb;
  allowed_fields constant text[] := array['background', 'equipment', 'abilities', 'appearance', 'personality', 'goals', 'notes', 'nivel20_url'];
begin
  if draft is null or jsonb_typeof(draft) <> 'object'
    or jsonb_typeof(coalesce(draft -> 'private_fields', '[]'::jsonb)) <> 'array' then
    raise exception 'Invalid character sheet';
  end if;

  if target_id is not null then
    select * into profile from public.characters c where c.id = target_id and c.user_id = (select auth.uid());
    if not found then raise exception 'Character not found'; end if;
  end if;

  select coalesce(jsonb_object_agg(field, coalesce(draft ->> field, '')), '{}'::jsonb)
    into private_values
  from jsonb_array_elements_text(coalesce(draft -> 'private_fields', '[]'::jsonb)) chosen(field)
  where field = any(allowed_fields);

  if exists (select 1 from jsonb_each_text(private_values) f where
    (f.key <> 'nivel20_url' and length(f.value) > 4000)
    or (f.key = 'nivel20_url' and (length(f.value) > 2048 or (f.value <> ''
      and f.value !~ '^https://(www\.)?nivel20\.com/[A-Za-z0-9][^[:space:][:cntrl:]]*$')))
  ) then
    raise exception 'Invalid private field';
  end if;

  profile := jsonb_populate_record(profile, draft - array(select jsonb_object_keys(private_values)));
  if private_values ? 'background' then profile.background := ''; end if;
  if private_values ? 'equipment' then profile.equipment := ''; end if;
  if private_values ? 'abilities' then profile.abilities := ''; end if;
  if private_values ? 'appearance' then profile.appearance := ''; end if;
  if private_values ? 'personality' then profile.personality := ''; end if;
  if private_values ? 'goals' then profile.goals := ''; end if;
  if private_values ? 'notes' then profile.notes := ''; end if;
  if private_values ? 'nivel20_url' then profile.nivel20_url := ''; end if;

  if target_id is null then
    insert into public.characters (name, character_class, level, race, organization_id, emoji, background, equipment, abilities, appearance, personality, goals, notes, nivel20_url)
    values (
      profile.name, coalesce(profile.character_class, ''), coalesce(profile.level, 1),
      coalesce(profile.race, ''), profile.organization_id, coalesce(profile.emoji, ''),
      coalesce(profile.background, ''), coalesce(profile.equipment, ''), coalesce(profile.abilities, ''), coalesce(profile.appearance, ''), coalesce(profile.personality, ''), coalesce(profile.goals, ''), coalesce(profile.notes, ''), coalesce(profile.nivel20_url, '')
    ) returning * into profile;
  else
    update public.characters set
      name = profile.name,
      character_class = profile.character_class,
      level = profile.level,
      race = profile.race,
      organization_id = profile.organization_id,
      emoji = profile.emoji,
      background = profile.background,
      equipment = profile.equipment,
      abilities = profile.abilities,
      appearance = profile.appearance,
      personality = profile.personality,
      goals = profile.goals,
      notes = profile.notes,
      nivel20_url = profile.nivel20_url
    where id = target_id and user_id = (select auth.uid()) returning * into profile;
    if not found then raise exception 'Character not editable'; end if;
  end if;

  insert into public.character_private_fields (character_id, fields) values (profile.id, private_values)
  on conflict (character_id) do update set fields = excluded.fields;

  return profile;
end;
$$;

create or replace function campaign_private.scoped_asset_access(bucket text, path text, operation text) returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  kind text := split_part(path,'/',1);
  pieces text[] := string_to_array(path,'/');
  row_id text;
  relation text;
  section text;
  campaign uuid;
  owner_id uuid;
  diary public.diary_entries%rowtype;
  linked boolean := false;
  portrait boolean := false;
  shared_gallery boolean := false;
  live boolean := false;
  can_write boolean;
  can_read boolean;
  image_suffix text := '\.(png|jpe?g|webp|gif|avif|bmp|tiff?)$';
begin
  if auth.uid() is null then return false; end if;
  if bucket = 'campaign-art' then
    if path !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/(cover|emblem)/[0-9a-f-]{36}\.(png|jpe?g|webp|gif|avif|bmp|tiff?)$'
      then return false; end if;
    campaign := kind::uuid;
    select coalesce(cover_path = path,false) or coalesce(emblem_path = path,false)
    into linked from public.campaigns where id = campaign;
    can_write := campaign_private.is_campaign_director(campaign);
    return case operation
      when 'read' then can_write or (linked and campaign_private.is_campaign_member(campaign))
      when 'insert' then can_write
      when 'delete' then can_write and not linked
      else false end;
  end if;

  if bucket = 'campaign-files' then
    relation := kind;
    row_id := pieces[case when kind = 'characters' then 3 else 2 end];
    if relation not in ('maps','map_events','points_of_interest','resources','diary_entries','organizations','characters','creatures','allies')
      then return false; end if;
    if relation = 'characters' then
      if path !~ '^characters/[0-9a-f-]{36}/[1-9][0-9]{0,9}/[0-9a-f-]{36}\.(pdf|png|jpe?g|webp|gif|avif|bmp|tiff?)$' then return false; end if;
    elsif path !~ ('^' || relation || '/[1-9][0-9]{0,9}/[0-9a-f-]{36}' || image_suffix) then
      return false;
    end if;
  elsif bucket = 'character-gallery' then
    relation := 'characters';
    row_id := pieces[2];
    if path !~ ('^[0-9a-f-]{36}/[1-9][0-9]{0,9}/[0-9a-f-]{36}' || image_suffix) then return false; end if;
  elsif bucket = 'campaign-entry-images' then
    relation := case kind when 'bestiary' then 'creatures' when 'npcs' then 'allies' when 'organizations' then 'organizations' end;
    row_id := pieces[2];
    if relation is null or path !~ ('^' || kind || '/[1-9][0-9]{0,9}/[0-9a-f-]{36}' || image_suffix) then return false; end if;
  else
    return false;
  end if;

  if row_id::bigint > 2147483647 then return false; end if;
  select a.campaign_id,a.owner_id into campaign,owner_id
  from campaign_private.asset_parents a where a.relation_name = relation and a.entry_id = row_id::integer;
  if not found or not campaign_private.is_campaign_member(campaign) then return false; end if;

  if relation = 'diary_entries' then
    select * into diary from public.diary_entries d where (d.campaign_id,d.id) = (campaign,row_id::integer);
    if not found then
      return operation in ('read','delete') and campaign_private.can_edit_chronicle_record(campaign,owner_id);
    end if;
    can_write := campaign_private.can_edit_chronicle_record(campaign,diary.author_user_id);
    linked := coalesce(diary.image_path = path,false);
    return case operation
      when 'read' then (linked and campaign_private.can_read_chronicle_record(campaign,diary.visibility,diary.author_user_id))
        or (not linked and can_write)
      when 'insert' then can_write
      when 'delete' then can_write and not linked
      else false end;
  end if;

  section := case relation when 'characters' then 'characters' when 'creatures' then 'bestiary'
    when 'allies' then 'npcs' when 'organizations' then 'organizations' else 'tracker' end;
  if relation = 'characters' then
    if owner_id is null or owner_id::text <> pieces[case when bucket = 'character-gallery' then 1 else 2 end]
      then return false; end if;
  end if;

  if bucket = 'campaign-files' then
    if relation = 'characters' then
      select coalesce(c.image_path = path,false),
        coalesce(c.sheet_file_path = path,false) or coalesce(c.image_path = path,false)
      into portrait,linked from public.characters c where c.id = row_id::integer and c.campaign_id = campaign;
    elsif relation = 'maps' then
      select m.file_path = path into linked from public.maps m where m.id = row_id::integer and m.campaign_id = campaign;
    else
      execute format('select coalesce(image_path = $1,false) from public.%I where id = $2 and campaign_id = $3',relation)
        into linked using path,row_id::integer,campaign;
    end if;
  elsif bucket = 'character-gallery' then
    select true,g.shared into linked,shared_gallery from public.character_gallery g
    where g.object_path = path and g.campaign_id = campaign;
  else
    select exists(select 1 from public.campaign_entry_images g where g.object_path = path and g.campaign_id = campaign) into linked;
  end if;
  linked := coalesce(linked,false);

  can_write := case when relation = 'maps' then campaign_private.permitted_in(campaign,'admin',3)
    when relation = 'characters' then
      (owner_id = auth.uid() and campaign_private.permitted_in(campaign,section,2))
      or (bucket = 'character-gallery' and campaign_private.is_campaign_director(campaign))
    else campaign_private.permitted_in(campaign,section,2) end;

  if operation = 'insert' then
    if not can_write then return false; end if;
    execute format('select exists(select 1 from public.%I where id = $1 and campaign_id = $2)',relation)
      into live using row_id::integer,campaign;
    return live;
  end if;
  if operation = 'delete' then return can_write and not linked; end if;
  if operation <> 'read' then return false; end if;
  if can_write and not linked then return true; end if;
  if not linked then return false; end if;
  if relation = 'characters' then
    return (owner_id = auth.uid() and campaign_private.permitted_in(campaign,'characters',1))
      or ((portrait or (bucket = 'character-gallery' and shared_gallery))
        and campaign_private.permitted_in(campaign,'characters',1))
      or (bucket = 'character-gallery' and campaign_private.is_campaign_director(campaign));
  end if;
  if relation = 'maps' then
    select m.is_active into live from public.maps m where m.id = row_id::integer and m.campaign_id = campaign;
    return can_write or (live and campaign_private.permitted_in(campaign,'tracker',1));
  end if;
  return campaign_private.permitted_in(campaign,section,1);
end;
$$;

create function public.character_gallery_owner(target integer)
returns uuid language sql security invoker set search_path = ''
as $$ select campaign_private.character_gallery_parent(target) $$;
revoke all on function public.character_gallery_owner(integer) from public,anon,authenticated;
grant execute on function public.character_gallery_owner(integer) to authenticated;
