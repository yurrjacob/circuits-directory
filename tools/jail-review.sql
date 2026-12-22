-- To Review > Jail and bot scores on To Review (Jacob, 2026-12-22). Applied
-- to circuits-com as jail_review.
--
-- A jailed account waits in To Review until staff decide: Keep in jail marks
-- it reviewed, Release and Delete take it out of jail. Directory > Jail keeps
-- the whole record. A jailing done by staff is already a decision, so only
-- the bot score's own jailings wait. The 34 jailed on 2026-12-21 were jailed
-- at Jacob's word ("Jail all 34"), so they start reviewed.

alter table public.account_flags add column if not exists reviewed_at timestamptz;
alter table public.account_flags add column if not exists reviewed_by text;

update public.account_flags set reviewed_at = coalesce(jailed_at, now()), reviewed_by = 'Jacob, Jail all 34 (2026-12-21)'
 where status = 'jailed' and reviewed_at is null;

create or replace function public.jail_account(p_user uuid, p_reason text, p_actor text)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare slugs text[]; pj boolean; h text; quiet boolean := coalesce(current_setting('circuits.jail_quiet', true), '') = 'on';
        by_staff boolean := is_staff();
begin
  perform set_config('circuits.jail', 'on', true);
  select coalesce(array_agg(co.slug), '{}') into slugs from company_users cu join companies co on co.slug = cu.company_slug
   where cu.user_id = p_user and co.suspended_at is null;
  update companies set suspended_at = now() where slug = any(slugs);
  update profiles set suspended_at = now() where user_id = p_user and suspended_at is null returning true into pj;
  perform set_config('circuits.jail', '', true);
  update account_flags set status = 'jailed', jailed_at = now(), jailed_slugs = slugs, profile_jailed = coalesce(pj, false),
         reviewed_at = case when by_staff then now() end, reviewed_by = case when by_staff then p_actor end
   where user_id = p_user;
  select handle into h from profiles where user_id = p_user;
  insert into security_log (actor, action, target, detail)
  values (p_actor, 'jail_account', coalesce(h, p_user::text), jsonb_build_object('reason', p_reason, 'companies', slugs));
  if not quiet then
    perform notify_user(p_user, 'Your account is under review',
      'We check new accounts to keep spam off Circuits.com, and yours was held for a quick look by our team. '
      || 'While it is under review your page is hidden. Nothing has been deleted. Most reviews finish within one business day; '
      || 'reply through the Contact page if you have a question.', '/contact');
    perform notify_staff('Account in jail: ' || coalesce('circuits.com/' || h, p_user::text),
      coalesce(h, 'An account') || ' was put in jail and is hidden until staff look at it.' || E'\n\n' || p_reason,
      '/portal#admin');
  end if;
end $function$;

-- Keep in jail: staff looked and it stays hidden
create or replace function public.admin_keep_jailed(p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare h text;
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  update account_flags set reviewed_at = now(), reviewed_by = auth_email() where user_id = p_user and status = 'jailed';
  select handle into h from profiles where user_id = p_user;
  insert into security_log (actor, action, target, detail) values (auth_email(), 'keep_jailed', coalesce(h, p_user::text), '{}'::jsonb);
end $$;
revoke execute on function public.admin_keep_jailed(uuid) from public, anon;
grant execute on function public.admin_keep_jailed(uuid) to authenticated;

drop function if exists public.admin_flagged_accounts();
create or replace function public.admin_flagged_accounts()
returns table(user_id uuid, handle text, display_name text, email text, created_at timestamptz, confirmed boolean,
              score int, reasons text[], sanctions text, status text, company_slug text, company_name text,
              published boolean, checked_at timestamptz, reviewed_at timestamptz)
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  return query
    select f.user_id, p.handle, p.display_name, u.email::text, u.created_at, u.email_confirmed_at is not null,
           f.score, f.reasons, f.sanctions, f.status, c.slug, c.name, c.published, f.checked_at, f.reviewed_at
      from account_flags f join auth.users u on u.id = f.user_id
      left join profiles p on p.user_id = f.user_id
      left join lateral (select co.slug, co.name, co.published from company_users cu join companies co on co.slug = cu.company_slug
                          where cu.user_id = f.user_id order by cu.created_at limit 1) c on true
     where f.status <> 'clear'
     order by (f.status = 'jailed') desc, f.sanctions_hold desc, f.score desc, u.created_at desc;
end $$;
revoke execute on function public.admin_flagged_accounts() from public, anon;
grant execute on function public.admin_flagged_accounts() to authenticated;

-- the bot score for every account, keyed by user id and by each company slug
-- and handle it runs, so To Review can show it beside any row
create or replace function public.admin_bot_scores()
returns table(key text, score int, status text)
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  return query
    with owners as (
      select cu.user_id, f.score, coalesce(f.status, 'unscored') status, co.slug, co.handle
        from company_users cu join companies co on co.slug = cu.company_slug left join account_flags f on f.user_id = cu.user_id)
    select u.id::text, f.score, coalesce(f.status, 'unscored') from auth.users u left join account_flags f on f.user_id = u.id
    union all
    select k, max(o.score), (array_agg(o.status order by o.score desc nulls last))[1]
      from owners o, lateral (values (lower(o.slug)), (lower(o.handle))) v(k) where k is not null group by k;
end $$;
revoke execute on function public.admin_bot_scores() from public, anon;
grant execute on function public.admin_bot_scores() to authenticated;

create or replace function public.admin_review_counts()
returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object(
    'applications', (select count(*) from applications where status = 'Pending' and not is_club and not is_part),
    'upgrades', (select count(*) from upgrade_requests u where u.handled_at is null
                   and not exists (select 1 from companies c where c.slug = u.company_slug and c.kind = 'club')),
    'parts', (select count(*) from applications where status = 'Pending' and is_part and not is_club),
    'employment', (select count(*) from jobs where closed_at is null and paid_until is null)
                + (select count(*) from profiles where talent_listed and talent_status = 'Pending'),
    'clubapps', (select count(*) from companies where kind = 'club' and club_status = 'Pending'),
    'rjail', (select count(*) from account_flags where status = 'jailed' and reviewed_at is null));
end $function$;

-- Fix (2026-12-22, applied as bot_signals_uc_id_fix): bot_signals read uc.id,
-- but uc only selects created_at, email_confirmed_at and raw_user_meta_data,
-- so every score failed from 2026-12-21. The nightly rescan errored and the
-- save triggers swallowed it as a warning, leaving new sign-ups unscored.
-- The check now reads p_user; tools/bot-jail.sql carries the corrected line.
