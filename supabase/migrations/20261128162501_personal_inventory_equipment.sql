alter table public.character_inventory
  add column equipped boolean not null default false,
  add column attuned boolean not null default false;

grant update(equipped,attuned) on public.character_inventory to authenticated;

create policy character_inventory_owner_update on public.character_inventory for update to authenticated
using (
  (select campaign_private.permitted('characters', 2)) and exists (
    select 1 from public.characters ch where (ch.campaign_id,ch.id,ch.user_id) =
      (character_inventory.campaign_id,character_inventory.character_id,(select auth.uid()))
  )
)
with check (
  (select campaign_private.permitted('characters', 2)) and exists (
    select 1 from public.characters ch where (ch.campaign_id,ch.id,ch.user_id) =
      (character_inventory.campaign_id,character_inventory.character_id,(select auth.uid()))
  )
);
