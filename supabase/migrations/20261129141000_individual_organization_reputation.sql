-- Existing faction_reputation.score is the collective base. Effective scores are derived at read time.
alter table public.organizations add column reputation_weight smallint not null default 50
  check (reputation_weight between 0 and 100);

create table public.character_reputation (
  campaign_id uuid not null,
  organization_id integer not null,
  character_id integer not null,
  score smallint not null default 0 check (score between -100 and 100),
  shared boolean not null default false,
  primary key (campaign_id,organization_id,character_id),
  foreign key (campaign_id,organization_id) references public.organizations(campaign_id,id) on delete cascade,
  foreign key (campaign_id,character_id) references public.characters(campaign_id,id) on delete cascade
);

create table public.character_reputation_history (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null,
  organization_id integer not null,
  character_id integer not null,
  previous_score smallint not null,
  score smallint not null,
  previous_shared boolean not null,
  shared boolean not null,
  reason text not null check (length(btrim(reason)) between 1 and 2000),
  author_id uuid references public.profiles on delete set null,
  author_name text not null,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (campaign_id,organization_id,character_id) references public.character_reputation on delete cascade
);
create index character_reputation_sheet_idx on public.character_reputation(campaign_id,character_id);
create index character_reputation_history_target_idx
  on public.character_reputation_history(campaign_id,character_id,organization_id,created_at desc);
create index organization_character_members_idx on public.characters(campaign_id,organization_id)
  where organization_id is not null;

alter table public.character_reputation enable row level security;
alter table public.character_reputation_history enable row level security;
revoke all on public.character_reputation, public.character_reputation_history from public,anon,authenticated;
grant select on public.character_reputation, public.character_reputation_history to authenticated;

create policy character_reputation_read on public.character_reputation for select to authenticated
using (campaign_id = (select campaign_private.selected_campaign()) and (
  campaign_private.is_campaign_director(campaign_id) or (
    campaign_private.permitted_in(campaign_id,'organizations',1)
    and campaign_private.can_discover(campaign_id,'organizations',organization_id::text)
    and exists (select 1 from public.characters ch
      where ch.id=character_id and ch.user_id=(select auth.uid()))
  )
));
create policy character_reputation_history_read on public.character_reputation_history for select to authenticated
using (exists (select 1 from public.character_reputation r where
  (r.campaign_id,r.organization_id,r.character_id) =
  (character_reputation_history.campaign_id,character_reputation_history.organization_id,character_reputation_history.character_id)));

-- One active character per row. Group membership is currently by account, so
-- every character of a current member participates. A missing score contributes zero.
create function campaign_private.faction_influence(c uuid, faction integer, party integer, include_private boolean)
returns table (average_score numeric, active_characters integer)
language sql stable security invoker set search_path=''
as $$
  select coalesce(avg(coalesce(r.score,0)),0), count(*)::integer
  from public.characters ch
  join public.inventory_group_members m on (m.campaign_id,m.user_id)=(ch.campaign_id,ch.user_id)
  join public.campaign_members cm on (cm.campaign_id,cm.user_id)=(m.campaign_id,m.user_id)
  join public.inventory_groups g on (g.campaign_id,g.id)=(m.campaign_id,m.group_id)
  left join public.character_reputation r
    on (r.campaign_id,r.organization_id,r.character_id)=(ch.campaign_id,faction,ch.id)
    and (include_private or r.shared)
  where (m.campaign_id,m.group_id)=(c,party) and g.archived_at is null
$$;
revoke all on function campaign_private.faction_influence(uuid,integer,integer,boolean) from public,anon,authenticated;

create function campaign_private.effective_faction_score(base integer, average_score numeric, weight integer)
returns integer language sql immutable security invoker set search_path=''
as $$ select greatest(-100,least(100,round(base + average_score * weight / 100)::integer)) $$;
revoke all on function campaign_private.effective_faction_score(integer,numeric,integer) from public,anon,authenticated;

create function campaign_private.group_reputation(faction integer, target_character integer)
returns table (organization_id integer, group_id integer, group_name text, score integer, visible boolean,
  weight integer, average_score numeric, active_characters integer, influence numeric, effective_score integer, shared_score integer)
language sql stable security definer set search_path=''
as $$
  with scope as (
    select c, campaign_private.is_campaign_director(c) as director
    from (select campaign_private.selected_campaign() as c) selected
  )
  select r.organization_id,r.group_id,g.name::text,r.score,r.visible,o.reputation_weight::integer,
    case when s.director then own.average_score end,
    case when s.director then own.active_characters end,
    case when s.director then own.average_score * o.reputation_weight / 100 end,
    campaign_private.effective_faction_score(r.score,own.average_score,o.reputation_weight),
    campaign_private.effective_faction_score(r.score,shared.average_score,o.reputation_weight)
  from scope s
  join public.faction_reputation r on r.campaign_id=s.c
  join public.organizations o on (o.campaign_id,o.id)=(r.campaign_id,r.organization_id)
  join public.inventory_groups g on (g.campaign_id,g.id)=(r.campaign_id,r.group_id)
  cross join lateral campaign_private.faction_influence(s.c,r.organization_id,r.group_id,s.director) own
  cross join lateral campaign_private.faction_influence(s.c,r.organization_id,r.group_id,false) shared
  where auth.uid() is not null and (faction is null or r.organization_id=faction)
    and campaign_private.can_discover(s.c,'organizations',o.id::text)
    and (target_character is null or exists (
      select 1 from public.characters ch join public.inventory_group_members m
        on (m.campaign_id,m.user_id)=(ch.campaign_id,ch.user_id)
      where (ch.campaign_id,ch.id,m.group_id)=(s.c,target_character,r.group_id)
        and (s.director or ch.user_id=auth.uid())
    ))
    and (s.director or (r.visible and campaign_private.permitted_in(s.c,'organizations',1)
      and campaign_private.permitted_in(s.c,'tracker',1)
      and exists(select 1 from public.inventory_group_members m where
        (m.campaign_id,m.group_id,m.user_id)=(s.c,r.group_id,auth.uid()))))
$$;
revoke all on function campaign_private.group_reputation(integer,integer) from public,anon,authenticated;
grant execute on function campaign_private.group_reputation(integer,integer) to authenticated;

create function public.group_reputation(faction integer default null, target_character integer default null)
returns table (organization_id integer, group_id integer, group_name text, score integer, visible boolean,
  weight integer, average_score numeric, active_characters integer, influence numeric, effective_score integer, shared_score integer)
language sql stable security invoker set search_path=''
as $$ select * from campaign_private.group_reputation(faction,target_character) $$;

create function campaign_private.organization_character_members(faction integer)
returns table (id integer, name text, character_class text)
language sql stable security definer set search_path=''
as $$
  select ch.id,ch.name::text,ch.character_class::text
  from public.characters ch join public.organizations o on (o.campaign_id,o.id)=(ch.campaign_id,ch.organization_id)
  where ch.campaign_id=(select campaign_private.selected_campaign()) and o.id=faction
    and campaign_private.permitted_in(ch.campaign_id,'characters',1)
    and campaign_private.permitted_in(ch.campaign_id,'organizations',1)
    and campaign_private.can_discover(ch.campaign_id,'organizations',o.id::text)
  order by ch.name,ch.id
$$;
revoke all on function campaign_private.organization_character_members(integer) from public,anon,authenticated;
grant execute on function campaign_private.organization_character_members(integer) to authenticated;

create function public.organization_character_members(faction integer)
returns table (id integer, name text, character_class text)
language sql stable security invoker set search_path=''
as $$ select * from campaign_private.organization_character_members(faction) $$;

create function campaign_private.manage_faction_reputation(action text, payload jsonb)
returns void language plpgsql security definer set search_path=''
as $$
declare
  c uuid := campaign_private.selected_campaign();
  faction integer := (payload->>'organization_id')::integer;
  target integer := (payload->>'character_id')::integer;
  party integer := (payload->>'group_id')::integer;
  entry integer := (payload->>'member_id')::integer;
  next_score integer := (payload->>'score')::integer;
  next_shared boolean := coalesce((payload->>'shared')::boolean,false);
  reason_text text := btrim(payload->>'reason');
  previous public.character_reputation;
  old_base integer;
begin
  if auth.uid() is null or not campaign_private.is_campaign_director(c) then
    raise exception 'Se requiere permiso de director' using errcode='42501';
  end if;
  if not exists(select 1 from public.organizations o where (o.campaign_id,o.id)=(c,faction)) then
    raise exception 'Organización no disponible';
  end if;

  case action
    when 'member' then
      if payload->>'kind'='npc' then
        update public.allies a
        set organization_id=case when (payload->>'remove')::boolean then null else faction end,
          role=coalesce(payload->>'role',a.role)
        where (a.campaign_id,a.id)=(c,entry)
          and (not coalesce((payload->>'remove')::boolean,false) or a.organization_id=faction);
      elsif payload->>'kind'='character' then
        update public.characters ch set organization_id=case when (payload->>'remove')::boolean then null else faction end
        where (ch.campaign_id,ch.id)=(c,entry)
          and (not coalesce((payload->>'remove')::boolean,false) or ch.organization_id=faction);
      else
        raise exception 'Tipo de miembro desconocido';
      end if;
      if not found then raise exception 'Miembro no disponible'; end if;
    when 'weight' then
      update public.organizations set reputation_weight=(payload->>'weight')::smallint where (campaign_id,id)=(c,faction);
    when 'base' then
      if next_score is null or next_score not between -100 and 100 then
        raise exception 'La reputación debe estar entre -100 y +100';
      end if;
      select r.score into strict old_base from public.faction_reputation r
        where (r.campaign_id,r.organization_id,r.group_id)=(c,faction,party) for update;
      if next_score = old_base then return; end if;
      if old_base is distinct from (payload->>'previous_score')::integer then
        raise exception 'La reputación base ha cambiado. Actualiza el panel antes de guardar.';
      end if;
      perform campaign_private.change_reputation(c,faction,party,next_score-old_base,reason_text,
        (payload->>'session_id')::uuid,null);
    when 'individual' then
      if next_score is null or next_score not between -100 and 100 or coalesce(length(reason_text),0) not between 1 and 2000 then
        raise exception 'Indica una reputación entre -100 y +100 y un motivo';
      end if;
      insert into public.character_reputation(campaign_id,organization_id,character_id)
        values(c,faction,target) on conflict do nothing;
      select * into strict previous from public.character_reputation r
        where (r.campaign_id,r.organization_id,r.character_id)=(c,faction,target) for update;
      if (previous.score,previous.shared)=(next_score,next_shared) then return; end if;
      if (previous.score,previous.shared) is distinct from
        ((payload->>'previous_score')::integer, (payload->>'previous_shared')::boolean) then
        raise exception 'La reputación individual ha cambiado. Actualiza el panel antes de guardar.';
      end if;
      update public.character_reputation r set score=next_score,shared=next_shared
        where (r.campaign_id,r.organization_id,r.character_id)=(c,faction,target);
      insert into public.character_reputation_history(campaign_id,organization_id,character_id,previous_score,
        score,previous_shared,shared,reason,author_id,author_name)
      select c,faction,target,previous.score,next_score,previous.shared,next_shared,reason_text,p.id,p.username
        from public.profiles p where p.id=auth.uid();
    else raise exception 'Operación de reputación desconocida';
  end case;
end;
$$;
revoke all on function campaign_private.manage_faction_reputation(text,jsonb) from public,anon,authenticated;
grant execute on function campaign_private.manage_faction_reputation(text,jsonb) to authenticated;
create function public.manage_faction_reputation(action text, payload jsonb)
returns void language sql security invoker set search_path=''
as $$ select campaign_private.manage_faction_reputation(action,payload) $$;

revoke all on function public.group_reputation(integer,integer), public.organization_character_members(integer),
  public.manage_faction_reputation(text,jsonb) from public,anon,authenticated;
grant execute on function public.group_reputation(integer,integer), public.organization_character_members(integer),
  public.manage_faction_reputation(text,jsonb) to authenticated;

-- Shop discounts consume only the score founded on shared influence.
create or replace function campaign_private.trade_at_shop(request_id uuid, target uuid, buyer integer, action text, units integer, item integer, ceiling bigint)
returns public.shop_transactions language plpgsql security definer set search_path=''
as $$
declare c uuid := campaign_private.selected_campaign();
declare actor uuid := auth.uid();
declare product public.shop_products;
declare shop public.campaign_shops;
declare receipt public.shop_transactions;
declare owned public.character_inventory;
declare amount bigint;
declare reduction integer := 0;
declare received integer;
declare lot campaign_private.shop_lots;
begin
  if actor is null or not campaign_private.permitted_in(c,'characters',2)
    or not campaign_private.permitted_in(c,'tracker',1) then raise exception 'Permiso de comercio requerido'; end if;
  if request_id is null or units is null or units not between 1 and 10000 or action is null or action not in ('buy','sell')
    or (action = 'sell') <> (item is not null) then raise exception 'Operación inválida'; end if;

  perform pg_advisory_xact_lock(hashtextextended(request_id::text, 32));
  select * into receipt from public.shop_transactions where id=request_id;
  if found then
    if (receipt.campaign_id,receipt.author_id,receipt.product_id,receipt.character_id,receipt.operation,receipt.quantity)
       is distinct from (c,actor,target,buyer,action,units) or receipt.item_id is distinct from item then
      raise exception 'Solicitud incompatible';
    end if;
    return receipt;
  end if;

  perform 1 from public.characters ch where (ch.campaign_id,ch.id,ch.user_id)=(c,buyer,actor) for key share;
  if not found then raise exception 'Selecciona un personaje propio'; end if;
  select p.* into product from public.shop_products p where (p.campaign_id,p.id)=(c,target) and p.available for update;
  if not found then raise exception 'Producto no disponible'; end if;
  select s.* into shop from public.campaign_shops s where (s.campaign_id,s.id)=(c,product.shop_id) for share;
  if not found or not campaign_private.shop_open(c,shop.id) then raise exception 'Tienda no disponible'; end if;

  if action = 'buy' then
    if product.stock < units then raise exception 'Existencias insuficientes'; end if;
    if exists (select 1 from public.faction_reputation r join public.inventory_group_members m
      on (m.campaign_id,m.group_id)=(r.campaign_id,r.group_id)
      join public.inventory_groups g on (g.campaign_id,g.id)=(r.campaign_id,r.group_id)
      join public.organizations o on (o.campaign_id,o.id)=(r.campaign_id,r.organization_id)
      cross join lateral campaign_private.faction_influence(c,r.organization_id,r.group_id,false) influence
      where r.campaign_id=c and r.organization_id=shop.faction_id and r.visible
        and campaign_private.can_discover(c,'organizations',o.id::text)
        and campaign_private.effective_faction_score(r.score,influence.average_score,o.reputation_weight)>=shop.reputation_minimum
        and m.user_id=actor and g.archived_at is null) then
      reduction := shop.discount;
    end if;
    amount := greatest(1,ceil(product.price::numeric*(100-reduction)/100))::bigint*units;
    if ceiling is null or amount > ceiling then raise exception 'El precio ha cambiado'; end if;
    perform campaign_private.change_wallet(c,null,buyer,product.denomination,-amount);
    update public.shop_products set stock=stock-units where id=product.id;
    insert into public.character_inventory(campaign_id,character_id,item_name,quantity,description)
      values(c,buyer,product.name,units,product.description) returning id into received;
    insert into campaign_private.shop_lots(item_id,product_id,remaining,paid_per_unit)
    values(received,target,units,amount/units);
  else
    if product.sell_price = 0 then raise exception 'Esta tienda no compra el producto'; end if;
    select * into owned from public.character_inventory i
      where (i.campaign_id,i.character_id,i.id)=(c,buyer,item) for update;
    if not found or owned.quantity < units or lower(btrim(owned.item_name)) <> lower(btrim(product.name))
      or coalesce((owned.details).quest_item,false) then raise exception 'Objeto no disponible para venta'; end if;
    select * into lot from campaign_private.shop_lots l where (l.item_id,l.product_id)=(item,target) for update;
    if not found or lot.remaining < units then raise exception 'Solo se recompran unidades vendidas por esta tienda'; end if;
    amount := least(product.sell_price,lot.paid_per_unit)*units;
    if ceiling is null or amount < ceiling then raise exception 'El precio ha cambiado'; end if;
    if lot.remaining = units then delete from campaign_private.shop_lots where item_id=item;
    else update campaign_private.shop_lots set remaining=remaining-units where item_id=item; end if;
    if owned.quantity = units then delete from public.character_inventory where id=owned.id;
    else update public.character_inventory set quantity=quantity-units where id=owned.id; end if;
    update public.shop_products set stock=stock+units where id=product.id;
    perform campaign_private.change_wallet(c,null,buyer,product.denomination,amount);
  end if;
  insert into public.shop_transactions(id,campaign_id,shop_id,product_id,author_id,character_id,item_id,
                                    operation,quantity,total,denomination,product_name)
  values(request_id,c,shop.id,target,actor,buyer,item,action,units,amount,product.denomination,product.name)
  returning * into receipt;
  return receipt;
end;
$$;
