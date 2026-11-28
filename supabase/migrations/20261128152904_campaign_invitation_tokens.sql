create table campaign_private.campaign_invitations (
  digest bytea primary key,
  campaign_id uuid not null references public.campaigns on delete cascade,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  remaining integer check (remaining >= 0)
);
create index campaign_invitations_by_campaign on campaign_private.campaign_invitations(campaign_id);
create table campaign_private.pending_campaign_invitations (
  user_id uuid primary key references auth.users on delete cascade,
  digest bytea not null references campaign_private.campaign_invitations on delete cascade
);
create table campaign_private.campaign_invitation_redemptions (
  digest bytea references campaign_private.campaign_invitations on delete cascade,
  user_id uuid references auth.users on delete cascade,
  redeemed_at timestamptz not null default now(),
  primary key(digest,user_id)
);
alter table campaign_private.campaign_invitations enable row level security;
alter table campaign_private.pending_campaign_invitations enable row level security;
alter table campaign_private.campaign_invitation_redemptions enable row level security;
revoke all on campaign_private.campaign_invitations, campaign_private.pending_campaign_invitations,
  campaign_private.campaign_invitation_redemptions from public, anon, authenticated;

create function campaign_private.manage_campaign_invitation(action text, max_uses integer) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  target uuid := campaign_private.selected_campaign();
  token text;
begin
  if auth.uid() is null or not campaign_private.is_campaign_director(target) then
    raise exception 'Campaign director required' using errcode = '42501';
  end if;
  if action is null or action not in ('issue','revoke') or (max_uses is not null and max_uses < 1) then
    raise exception 'Invalid invitation settings' using errcode = '22023';
  end if;
  perform 1 from public.campaigns where id = target for update;
  update campaign_private.campaign_invitations set revoked_at = now()
    where campaign_id = target and revoked_at is null;
  if action = 'revoke' then return null; end if;

  token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into campaign_private.campaign_invitations(digest,campaign_id,expires_at,remaining)
    values (sha256(convert_to(token,'UTF8')),target,now() + interval '30 days',max_uses);
  return token;
end;
$$;
revoke all on function campaign_private.manage_campaign_invitation(text,integer) from public, anon, authenticated;
grant execute on function campaign_private.manage_campaign_invitation(text,integer) to authenticated;
create function public.manage_campaign_invitation(action text, max_uses integer default null) returns text
language sql security invoker set search_path = ''
as $$ select campaign_private.manage_campaign_invitation(action,max_uses); $$;
revoke all on function public.manage_campaign_invitation(text,integer) from public, anon, authenticated;
grant execute on function public.manage_campaign_invitation(text,integer) to authenticated;

create function campaign_private.invitation_available(token text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists(select 1 from campaign_private.campaign_invitations i
    where token ~ '^[0-9a-f]{64}$' and i.digest = sha256(convert_to(token,'UTF8'))
      and i.revoked_at is null and i.expires_at > now() and coalesce(i.remaining,1)>0);
$$;
revoke all on function campaign_private.invitation_available(text) from public, anon, authenticated;
grant execute on function campaign_private.invitation_available(text) to anon, authenticated;
create function public.check_campaign_invitation(token text) returns boolean
language sql stable security invoker set search_path = ''
return campaign_private.invitation_available(token);
revoke all on function public.check_campaign_invitation(text) from public, anon, authenticated;
grant execute on function public.check_campaign_invitation(text) to anon, authenticated;

create function campaign_private.redeem_campaign_invitation(invite_digest bytea, actor uuid) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  invite campaign_private.campaign_invitations;
  already_member boolean;
begin
  if not exists(select 1 from auth.users u where u.id = actor and u.email_confirmed_at is not null)
    then return null; end if;

  select * into invite from campaign_private.campaign_invitations where digest = invite_digest for update;
  if not found then return null; end if;

  already_member := exists(select 1 from public.campaign_members m
    where (m.campaign_id,m.user_id) = (invite.campaign_id,actor));
  if exists(select 1 from campaign_private.campaign_invitation_redemptions r
    where (r.digest,r.user_id) = (invite_digest,actor)) then
    -- A callback may repeat. A removed member cannot reuse the same invitation.
    if not already_member then return null; end if;
  else
    if invite.revoked_at is not null or invite.expires_at <= now() or invite.remaining = 0
      then return null; end if;
    if not already_member then
      perform campaign_private.add_member(invite.campaign_id,actor,false);
      update campaign_private.campaign_invitations set remaining = remaining - 1
        where digest = invite_digest and remaining is not null;
    end if;
    insert into campaign_private.campaign_invitation_redemptions(digest,user_id) values(invite_digest,actor);
  end if;
  delete from campaign_private.pending_campaign_invitations
    where user_id = actor and digest = invite_digest;
  return (select slug from public.campaigns where id = invite.campaign_id);
end;
$$;
revoke all on function campaign_private.redeem_campaign_invitation(bytea,uuid) from public, anon, authenticated;

create function campaign_private.claim_campaign_invitation(token text) returns text
language sql security definer set search_path = ''
as $$
  select case when auth.uid() is not null and token ~ '^[0-9a-f]{64}$'
    then campaign_private.redeem_campaign_invitation(sha256(convert_to(token,'UTF8')),auth.uid()) end;
$$;
revoke all on function campaign_private.claim_campaign_invitation(text) from public, anon, authenticated;
grant execute on function campaign_private.claim_campaign_invitation(text) to authenticated;
create function public.claim_campaign_invitation(token text) returns text
language sql security invoker set search_path = ''
as $$ select campaign_private.claim_campaign_invitation(token); $$;
revoke all on function public.claim_campaign_invitation(text) from public, anon, authenticated;
grant execute on function public.claim_campaign_invitation(text) to authenticated;

create or replace function campaign_private.create_profile() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  token text := nullif(new.raw_user_meta_data ->> 'campaign_invite','');
  invite_digest bytea;
begin
  insert into public.profiles(id,username)
  values(new.id,coalesce(nullif(trim(new.raw_user_meta_data ->> 'username'),''),'player-' || new.id::text));

  if token is null and nullif(new.raw_user_meta_data ->> 'campaign_slug','') is null then return new; end if;
  if not campaign_private.invitation_available(token) then
    raise exception 'Campaign invitation unavailable' using errcode = '22023';
  end if;
  invite_digest := sha256(convert_to(token,'UTF8'));
  insert into campaign_private.pending_campaign_invitations(user_id,digest) values(new.id,invite_digest);
  if new.email_confirmed_at is not null
    and campaign_private.redeem_campaign_invitation(invite_digest,new.id) is null then
    raise exception 'Campaign invitation unavailable' using errcode = '22023';
  end if;
  return new;
end;
$$;

create function campaign_private.claim_after_email_confirmation() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  invite_digest bytea;
begin
  select digest into invite_digest from campaign_private.pending_campaign_invitations where user_id = new.id;
  if found then perform campaign_private.redeem_campaign_invitation(invite_digest,new.id); end if;
  return new;
end;
$$;
revoke all on function campaign_private.claim_after_email_confirmation() from public, anon, authenticated;
create trigger campaign_invitation_after_email_confirmation
after update of email_confirmed_at on auth.users for each row
when (old.email_confirmed_at is null and new.email_confirmed_at is not null)
execute function campaign_private.claim_after_email_confirmation();
