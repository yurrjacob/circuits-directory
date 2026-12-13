-- Staff alerts, 2026-10-12. Applied to the project; kept here as the record.
--
-- Jacob: "Need Email Sent to both our circuits.com email addresses that a New
-- Profile has been created and confirmed." notify_staff() writes an inbox
-- notice for every address in the staff table; the notifications insert
-- trigger has the notify edge function email each one to its owner, so the
-- recipients come from the staff table, never from a request.
-- (The new club alert lives in clubs.sql.)
create or replace function public.notify_profile_confirmed()
returns trigger language plpgsql security definer set search_path to 'public', 'auth' as $fn$
declare p profiles%rowtype;
begin
  if old.email_confirmed_at is not null or new.email_confirmed_at is null then return new; end if;
  select * into p from profiles where user_id = new.id;
  perform notify_staff('New profile confirmed: ' || coalesce(nullif(p.display_name, ''), p.handle, new.email),
    coalesce(nullif(p.display_name, ''), 'Someone') || ' created a profile' ||
    coalesce(' at circuits.com/' || p.handle, '') || ' and confirmed the email address ' || new.email || '.',
    coalesce('/' || p.handle, '/portal#admin'));
  return new;
end $fn$;
create trigger on_email_confirmed_trg after update of email_confirmed_at on auth.users
  for each row execute function notify_profile_confirmed();

-- 2026-10-28, All Profiles (Jacob: "When new individual profile URL has been
-- created it should populate into the All Profiles tab ... Currently we do
-- not know when a Profile URL is created"). All Profiles listed company pages
-- only, so 23 people with a profile and no page never appeared. Staff only.
create or replace function public.admin_profiles()
returns table(handle text, display_name text, email text, created_at timestamptz, confirmed boolean,
              company_slug text, company_name text, company_kind text, suspended_at timestamptz, source text)
language plpgsql stable security definer set search_path to 'public', 'auth' as $fn$
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  return query
    select p.handle, p.display_name, coalesce(p.email, u.email::text), p.created_at, (u.email_confirmed_at is not null),
           c.slug, c.name, c.kind, coalesce(c.suspended_at, p.suspended_at), 'profile'::text
      from profiles p
      left join auth.users u on u.id = p.user_id
      left join lateral (select c2.slug, c2.name, c2.kind, c2.suspended_at from company_users cu join companies c2 on c2.slug = cu.company_slug
                          where cu.user_id = p.user_id and c2.kind <> 'club' order by cu.created_at limit 1) c on true
    union all
    select c.handle, c.name, c.email, c.created_at, null::boolean, c.slug, c.name, c.kind, c.suspended_at, 'page'::text
      from companies c
     where c.kind <> 'club'
       and not exists (select 1 from company_users cu join profiles p on p.user_id = cu.user_id where cu.company_slug = c.slug)
    order by 4 desc;
end $fn$;
revoke execute on function public.admin_profiles() from public, anon;
grant execute on function public.admin_profiles() to authenticated;

-- ---- Manage Accounts (Jacob, 2026-10-30) ------------------------------------
-- Directory Admin, Manage Accounts: staff see every account, edit it, add live
-- keywords to it and change its address. Each function is staff only. The
-- sign-in email is changed by the auth edge function (tools/edge-auth.ts,
-- action admin_set_email), which checks the caller against the staff table.

create or replace function public.admin_accounts()
returns table(user_id uuid, handle text, display_name text, signin_email text, created_at timestamptz,
              confirmed boolean, last_sign_in timestamptz, company_slug text, company_name text,
              logo text, suspended_at timestamptz, kw_live int, kw_pending int, account_type text)
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  return query
    select p.user_id, p.handle, p.display_name, u.email::text, p.created_at,
           (u.email_confirmed_at is not null), u.last_sign_in_at,
           c.slug, c.name, coalesce(c.logo, p.photo_url), coalesce(c.suspended_at, p.suspended_at),
           coalesce((select count(*)::int from applications a where a.company_slug = c.slug and a.status = 'Approved'), 0),
           coalesce((select count(*)::int from applications a where a.company_slug = c.slug and a.status = 'Pending'), 0),
           p.account_type
      from profiles p
      left join auth.users u on u.id = p.user_id
      left join lateral (select c2.* from company_users cu join companies c2 on c2.slug = cu.company_slug
                          where cu.user_id = p.user_id and c2.kind <> 'club' order by cu.created_at limit 1) c on true
     order by p.created_at desc;
end $$;

-- a page for an account that has only a profile, as its owner's first save
-- would make it (register_company)
create or replace function public.admin_ensure_page(p_user uuid)
returns text language plpgsql security definer set search_path = public as $$
declare p profiles%rowtype; s text; n int := 0;
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  select * into p from profiles where user_id = p_user;
  if p.user_id is null then raise exception 'no profile' using errcode = 'no_data_found'; end if;
  select cu.company_slug into s from company_users cu join companies c on c.slug = cu.company_slug
   where cu.user_id = p_user and c.kind <> 'club' order by cu.created_at limit 1;
  if s is not null then return s; end if;
  s := p.handle;
  while exists (select 1 from companies c where c.slug = s) loop n := n + 1; s := p.handle || '-' || n; end loop;
  insert into companies (slug, name, contact, email, phone, logo, published)
  values (s, coalesce(nullif(p.display_name, ''), p.handle), nullif(p.display_name, ''), p.email, p.phone, p.photo_url, false);
  insert into company_users (user_id, company_slug, role) values (p.user_id, s, 'owner');
  update companies set handle = p.handle where slug = s;
  return s;
end $$;

-- Keywords staff add go live at once. The "request received" and "new listing
-- request" notices are for requests, so they stay quiet (circuits.admin_kw);
-- the owner gets one notice, bell and email, naming what went live. A keyword
-- already waiting is approved rather than added twice.
create or replace function public.admin_add_keywords(p_user uuid, p_keywords text[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare s text; c companies%rowtype; k text; kn text; added text[] := '{}'; skipped text[] := '{}'; pid uuid; lst text;
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  s := admin_ensure_page(p_user);
  select * into c from companies where slug = s;
  perform set_config('circuits.admin_kw', 'on', true);
  for k in select distinct on (norm_kw(trim(x))) trim(x) from unnest(coalesce(p_keywords, '{}')) x
            where length(trim(x)) between 2 and 60 limit 10 loop
    kn := norm_kw(k);
    if exists (select 1 from applications a where a.company_slug = s and a.keyword_norm = kn and a.status = 'Approved') then
      skipped := skipped || k; continue;
    end if;
    select a.id into pid from applications a where a.company_slug = s and a.keyword_norm = kn and a.status = 'Pending' limit 1;
    if pid is not null then
      update applications set status = 'Approved' where id = pid;
    else
      insert into applications (company, contact, email, phone, website, logo, keywords, keyword, status, terms, company_slug, company_handle)
      values (c.name, c.contact, c.email, c.phone, c.website, c.logo, array[k], k, 'Approved', true, s, c.handle);
    end if;
    added := added || k;
  end loop;
  perform set_config('circuits.admin_kw', 'off', true);
  if array_length(added, 1) > 0 then
    update companies set published = true where slug = s and not published;
    lst := array_to_string(added, ', ');
    perform notify_user(p_user,
      'Keywords added to your listing: ' || case when array_length(added, 1) = 1 then lst else array_length(added, 1) || ' keywords' end,
      'Circuits.com added ' || c.name || ' to the Directory under ' || lst || '. ' ||
      case when array_length(added, 1) = 1 then 'It is' else 'They are' end ||
      ' live now: buyers searching ' || case when array_length(added, 1) = 1 then 'it' else 'them' end ||
      ' find your listing. Manage your keywords under Your Listings in your dashboard.',
      '/portal#listings');
  end if;
  insert into security_log (actor, action, target, detail)
  values (auth_email(), 'admin_add_keywords', s, jsonb_build_object('added', to_jsonb(added), 'skipped', to_jsonb(skipped)));
  return jsonb_build_object('slug', s, 'added', to_jsonb(added), 'skipped', to_jsonb(skipped));
end $$;

-- a new circuits.com/address: the profile and its own page move together,
-- checked the same way a person's own change is
create or replace function public.admin_set_handle(p_user uuid, p_handle text)
returns text language plpgsql security definer set search_path = public as $$
declare h text := lower(trim(coalesce(p_handle, ''))); s text; why text; old text;
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  select handle into old from profiles where user_id = p_user;
  if old is null then raise exception 'no profile' using errcode = 'no_data_found'; end if;
  select cu.company_slug into s from company_users cu join companies c on c.slug = cu.company_slug
   where cu.user_id = p_user and c.kind <> 'club' order by cu.created_at limit 1;
  why := handle_taken(h, p_user, s);
  if why <> '' then raise exception 'handle_%', why using errcode = 'check_violation'; end if;
  update profiles set handle = h where user_id = p_user;
  if s is not null then update companies set handle = h where slug = s; end if;
  insert into security_log (actor, action, target, detail)
  values (auth_email(), 'admin_set_handle', h, jsonb_build_object('from', old));
  return h;
end $$;

revoke execute on function public.admin_accounts(), public.admin_ensure_page(uuid), public.admin_add_keywords(uuid, text[]), public.admin_set_handle(uuid, text) from anon;

-- notify_applications and notify_applications_batch return early while
-- circuits.admin_kw is on. Added in place, so the rest of each stays as it is:
do $do$
declare d text;
begin
  d := pg_get_functiondef('public.notify_applications'::regproc);
  if position('circuits.admin_kw' in d) = 0 then
    d := replace(d, E'begin\n  if tg_op = ''DELETE'' then',
      E'begin\n  -- staff adding live keywords (admin_add_keywords) send their own notice\n  if current_setting(''circuits.admin_kw'', true) = ''on'' then return coalesce(new, old); end if;\n  if tg_op = ''DELETE'' then');
    if position('circuits.admin_kw' in d) = 0 then raise exception 'notify_applications: anchor not found'; end if;
    execute d;
  end if;
  d := pg_get_functiondef('public.notify_applications_batch'::regproc);
  if position('circuits.admin_kw' in d) = 0 then
    d := replace(d, E'begin\n  for r in',
      E'begin\n  -- staff adding live keywords (admin_add_keywords) is not a request\n  if current_setting(''circuits.admin_kw'', true) = ''on'' then return null; end if;\n  for r in');
    if position('circuits.admin_kw' in d) = 0 then raise exception 'notify_applications_batch: anchor not found'; end if;
    execute d;
  end if;
end $do$;

-- ---- Site settings and Jakes button (Jacob, 2026-10-30) ---------------------
-- Small public settings the pages read; only the site owner changes them. The
-- first is contact_hide_mike: Jakes button on the dashboard hides Mike's card
-- on the Contact page. The contact form still emails every staff address.
create table if not exists public.site_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text
);
alter table public.site_settings enable row level security;
create policy site_settings_read on public.site_settings for select using (true);
grant select on public.site_settings to anon, authenticated;

-- the site owner is a staff row with site_owner set. The address is set on
-- the project directly and is deliberately not written here:
--   update public.staff set site_owner = true where lower(email) = lower('<site owner sign-in email>');
alter table public.staff add column if not exists site_owner boolean not null default false;

create or replace function public.is_site_owner()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.staff
                  where site_owner and lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;

create or replace function public.set_contact_hide_mike(p_hide boolean)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if not is_site_owner() then raise exception 'site owner only' using errcode = 'insufficient_privilege'; end if;
  insert into site_settings (key, value, updated_at, updated_by)
  values ('contact_hide_mike', to_jsonb(coalesce(p_hide, false)), now(), auth_email())
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by;
  insert into security_log (actor, action, target, detail)
  values (auth_email(), 'set_contact_hide_mike', 'contact', jsonb_build_object('hide', coalesce(p_hide, false)));
  return coalesce(p_hide, false);
end $$;
revoke execute on function public.set_contact_hide_mike(boolean) from anon;

insert into public.site_settings (key, value) values ('contact_hide_mike', 'false'::jsonb) on conflict (key) do nothing;

-- ---- Keywords at sign-up (Jacob, 2026-10-30) --------------------------------
-- The register form carries up to ten keywords in the sign-up metadata. When
-- the email is confirmed they become ordinary Pending requests on the
-- account's new page (one statement, so staff get one notice), and the owner
-- gets the usual "request received" notice. admin_ensure_page now calls the
-- internal ensure_page_for.
create or replace function public.ensure_page_for(p_user uuid)
returns text language plpgsql security definer set search_path = public as $$
declare p profiles%rowtype; s text; n int := 0;
begin
  select * into p from profiles where user_id = p_user;
  if p.user_id is null then return null; end if;
  select cu.company_slug into s from company_users cu join companies c on c.slug = cu.company_slug
   where cu.user_id = p_user and c.kind <> 'club' order by cu.created_at limit 1;
  if s is not null then return s; end if;
  s := p.handle;
  while exists (select 1 from companies c where c.slug = s) loop n := n + 1; s := p.handle || '-' || n; end loop;
  insert into companies (slug, name, contact, email, phone, logo, published)
  values (s, coalesce(nullif(p.display_name, ''), p.handle), nullif(p.display_name, ''), p.email, p.phone, p.photo_url, false);
  insert into company_users (user_id, company_slug, role) values (p.user_id, s, 'owner');
  update companies set handle = p.handle where slug = s;
  return s;
end $$;
revoke execute on function public.ensure_page_for(uuid) from public, anon, authenticated;

create or replace function public.admin_ensure_page(p_user uuid)
returns text language plpgsql security definer set search_path = public as $$
declare s text;
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  s := ensure_page_for(p_user);
  if s is null then raise exception 'no profile' using errcode = 'no_data_found'; end if;
  return s;
end $$;

-- the sign-up keywords pass the owner check (no session inside the trigger)
create or replace function public.guard_application_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if is_staff() then return new; end if;
  if current_setting('circuits.signup_kw', true) = 'on' then
    new.status := 'Pending';
    new.listing_price := null; new.banner_price := null; new.badge_price := null;
    new.fee := null; new.locked_position := null; new.paused := false;
    return new;
  end if;
  if new.company_slug is not null and not owns_company(new.company_slug) then
    raise exception 'That company is not yours to list.' using errcode = 'check_violation';
  end if;
  new.status          := 'Pending';
  new.listing_price   := null;
  new.banner_price    := null;
  new.badge_price     := null;
  new.fee             := null;
  new.locked_position := null;
  new.paused          := false;
  return new;
end $$;

create or replace function public.file_signup_keywords()
returns trigger language plpgsql security definer set search_path = public, auth as $$
declare s text; c companies%rowtype; kws jsonb;
begin
  if old.email_confirmed_at is not null or new.email_confirmed_at is null then return new; end if;
  kws := new.raw_user_meta_data -> 'keywords';
  if kws is null or jsonb_typeof(kws) <> 'array' or jsonb_array_length(kws) = 0 then return new; end if;
  s := ensure_page_for(new.id);
  if s is null then return new; end if;
  select * into c from companies where slug = s;
  perform set_config('circuits.signup_kw', 'on', true);
  insert into applications (company, contact, email, phone, website, logo, keywords, keyword, status, terms, company_slug, company_handle, message)
  select c.name, c.contact, coalesce(c.email, lower(new.email)), c.phone, c.website, c.logo, array[k.v], k.v, 'Pending', true, s, c.handle, '[Chosen at sign-up]'
    from (select distinct on (norm_kw(v)) v from (
            select trim(regexp_replace(regexp_replace(lower(x), '[^a-z0-9 ]', ' ', 'g'), '\s+', ' ', 'g')) v
              from jsonb_array_elements_text(kws) x limit 20) t
           where length(v) between 2 and 40
             and not exists (select 1 from applications a where a.company_slug = s and a.keyword_norm = norm_kw(t.v))
           limit 10) k;
  perform set_config('circuits.signup_kw', 'off', true);
  return new;
exception when others then
  -- a confirmation must never fail because of the keywords
  perform set_config('circuits.signup_kw', 'off', true);
  raise warning 'file_signup_keywords: %', sqlerrm;
  return new;
end $$;
create trigger file_signup_keywords_trg after update of email_confirmed_at on auth.users
  for each row execute function public.file_signup_keywords();

-- ---- Follow-up emails (Jacob, 2026-10-30) -----------------------------------
-- Each account gets each nudge once, from an hourly job:
--   confirm  never confirmed, 24 hours to 7 days after signing up: a fresh
--            one-time link from the notify function (kind confirm_reminder,
--            which only acts on a row here and mails the account's own email)
--   kw1      confirmed 1 to 3 days ago, no Directory keyword asked for yet
--   kw4      confirmed 4 to 10 days ago, still none
-- The keyword nudges are inbox notices (bell and email, button to /join).
create table if not exists public.account_nudges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('confirm', 'kw1', 'kw4')),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (user_id, kind)
);
alter table public.account_nudges enable row level security;
create policy account_nudges_staff_read on public.account_nudges for select to authenticated using (public.is_staff());

create or replace function public.account_has_keywords(p_user uuid)
returns boolean language sql stable security definer set search_path = public, auth as $$
  select exists (select 1 from applications a join company_users cu on cu.company_slug = a.company_slug
                  where cu.user_id = p_user and a.is_club = false and a.keyword is not null)
      or exists (select 1 from applications a join auth.users u on lower(u.email) = a.owner_email
                  where u.id = p_user and a.is_club = false and a.keyword is not null);
$$;

create or replace function public.send_account_nudges()
returns int language plpgsql security definer set search_path = public, auth, extensions as $$
declare r record; n int := 0; nm text;
begin
  for r in
    insert into account_nudges (user_id, kind)
    select u.id, 'confirm' from auth.users u join profiles p on p.user_id = u.id
     where u.email_confirmed_at is null and p.suspended_at is null
       and u.created_at < now() - interval '24 hours' and u.created_at > now() - interval '7 days'
    on conflict (user_id, kind) do nothing
    returning id
  loop
    perform net.http_post(
      url := 'https://ghpruernzhjwsgsezdyn.supabase.co/functions/v1/notify',
      body := jsonb_build_object('kind', 'confirm_reminder', 'id', r.id),
      headers := '{"Content-Type": "application/json"}'::jsonb);
    n := n + 1;
  end loop;
  for r in
    select u.id, p.handle, p.display_name, k.kind
      from auth.users u join profiles p on p.user_id = u.id
      cross join (values ('kw1', interval '1 day', interval '3 days'), ('kw4', interval '4 days', interval '10 days')) k(kind, lo, hi)
     where u.email_confirmed_at is not null and p.suspended_at is null
       and u.email_confirmed_at < now() - k.lo and u.email_confirmed_at > now() - k.hi
       and not exists (select 1 from staff s where lower(s.email) = lower(u.email))
       and not exists (select 1 from account_nudges an where an.user_id = u.id and an.kind = k.kind)
       and not account_has_keywords(u.id)
  loop
    insert into account_nudges (user_id, kind, sent_at) values (r.id, r.kind, now()) on conflict do nothing;
    nm := coalesce(nullif(r.display_name, ''), 'Your page');
    if r.kind = 'kw1' then
      perform notify_user(r.id, 'Choose your free Directory keywords',
        'Your page at circuits.com/' || r.handle || ' is set up, but buyers cannot find it yet.' || E'\n\n' ||
        'Pick up to 10 free Circuits-Keywords, the words buyers search, and your listing shows up under them. It takes about a minute.',
        '/join');
    else
      perform notify_user(r.id, 'Buyers still cannot find circuits.com/' || r.handle,
        'Your page has no Directory keywords yet, so it does not show up when buyers search.' || E'\n\n' ||
        'Your first 10 are free. Choose them now and we review them within one business day.',
        '/join');
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.send_account_nudges() from public, anon, authenticated;
revoke execute on function public.account_has_keywords(uuid) from public, anon, authenticated;

select cron.schedule('send-account-nudges', '23 * * * *', 'select public.send_account_nudges()');

-- ---- Stats for the founders (Jacob, 2026-10-30) -----------------------------
-- One staff-only call for the Admin Dashboard's Stats page. p_days limits the
-- funnel and the search figures (0 = all time); the weekly series always
-- covers the last 12 weeks. Staff and suspended accounts are left out.
create or replace function public.admin_stats(p_days int default 30)
returns jsonb language plpgsql stable security definer set search_path = public, auth as $$
declare since timestamptz; out jsonb;
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  since := case when coalesce(p_days, 0) > 0 then now() - make_interval(days => p_days) else '-infinity'::timestamptz end;
  with acc as (
    select p.user_id, p.created_at, (u.email_confirmed_at is not null) confirmed,
           exists (select 1 from company_users cu join companies c on c.slug = cu.company_slug
                    where cu.user_id = p.user_id and c.kind <> 'club') has_page,
           exists (select 1 from applications a join company_users cu on cu.company_slug = a.company_slug
                    where cu.user_id = p.user_id and not a.is_club and a.keyword is not null) asked,
           exists (select 1 from applications a join company_users cu on cu.company_slug = a.company_slug
                    where cu.user_id = p.user_id and not a.is_club and a.status = 'Approved' and a.keyword is not null) live
      from profiles p join auth.users u on u.id = p.user_id
     where p.suspended_at is null
       and not exists (select 1 from staff s where lower(s.email) = lower(u.email))
  ),
  weeks as (
    select generate_series(date_trunc('week', now()) - interval '11 weeks', date_trunc('week', now()), interval '1 week') wk
  )
  select jsonb_build_object(
    'days', coalesce(p_days, 0),
    'funnel', (select jsonb_build_object(
        'signed_up', count(*), 'confirmed', count(*) filter (where confirmed),
        'has_page', count(*) filter (where has_page), 'asked', count(*) filter (where asked),
        'live', count(*) filter (where live)) from acc where created_at >= since),
    'totals', jsonb_build_object(
        'accounts', (select count(*) from acc),
        'confirmed', (select count(*) from acc where confirmed),
        'accounts_live', (select count(*) from acc where live),
        'new_in_range', (select count(*) from acc where created_at >= since),
        'live_keywords', (select count(*) from applications where status = 'Approved' and not is_club and not paused and keyword is not null),
        'listed_companies', (select count(distinct company_slug) from applications where status = 'Approved' and not is_club and not paused and keyword is not null),
        'pending_keywords', (select count(*) from applications where status = 'Pending' and keyword is not null),
        'oldest_pending_days', (select floor(extract(epoch from now() - min(created_at)) / 86400) from applications where status = 'Pending' and keyword is not null),
        'clubs_approved', (select count(*) from companies where kind = 'club' and club_status = 'Approved'),
        'clubs_pending', (select count(*) from companies where kind = 'club' and club_status = 'Pending'),
        'club_people_pending', (select count(*) from companies c, jsonb_array_elements(coalesce(c.team, '[]') || coalesce(c.members, '[]')) e
                                  where c.kind = 'club' and e->>'status' = 'Pending'),
        'jobs_live', (select count(*) from jobs where closed_at is null and paid_until > now()),
        'jobs_waiting', (select count(*) from jobs where closed_at is null and paid_until is null),
        'talent_listed', (select count(*) from profiles where talent_listed and talent_status = 'Approved' and suspended_at is null),
        'searches', (select count(*) from searches where at >= since),
        'searches_missed', (select count(*) from searches where at >= since and hits = 0),
        'nudges_sent', (select count(*) from account_nudges where sent_at is not null)),
    'weekly', (select jsonb_agg(jsonb_build_object(
        'week', to_char(w.wk, 'YYYY-MM-DD'),
        'signups', (select count(*) from acc where created_at >= w.wk and created_at < w.wk + interval '1 week'),
        'kw_requests', (select count(*) from applications a where not a.is_club and a.keyword is not null and a.created_at >= w.wk and a.created_at < w.wk + interval '1 week'))
        order by w.wk) from weeks w),
    'top_keywords', (select coalesce(jsonb_agg(jsonb_build_object('keyword', k, 'companies', n) order by n desc, k), '[]') from (
        select min(keyword) k, count(distinct company_slug) n from applications
         where status = 'Approved' and not is_club and not paused and keyword is not null
         group by keyword_norm order by count(distinct company_slug) desc, min(keyword) limit 10) t),
    'backlog', (select jsonb_agg(jsonb_build_object('bucket', b, 'n', n) order by o) from (
        select o, b, (select count(*) from applications a where a.status = 'Pending' and a.keyword is not null
                       and a.created_at <= now() - lo and a.created_at > now() - hi) n
          from (values (1, 'Under 1 day', interval '0', interval '1 day'), (2, '1 to 3 days', interval '1 day', interval '3 days'),
                       (3, '3 to 7 days', interval '3 days', interval '7 days'), (4, 'Over 7 days', interval '7 days', interval '100 years')) v(o, b, lo, hi)) t),
    'top_searches', (select coalesce(jsonb_agg(jsonb_build_object('term', term, 'searches', n, 'misses', m) order by n desc), '[]') from (
        select q_norm term, count(*) n, count(*) filter (where hits = 0) m from searches
         where at >= since and q_norm is not null and q_norm <> '' group by q_norm order by count(*) desc limit 10) t)
  ) into out;
  return out;
end $$;
revoke execute on function public.admin_stats(int) from public, anon;

-- 2026-11-27, applied as notification_audience. Admin accounts see their
-- notifications split into Profile (their own account) and Admin (the staff
-- queue). Every staff alert goes through notify_staff, which now marks its
-- rows audience = 'admin'; everything else stays 'profile'. Existing staff
-- alerts were back-filled from their subjects (368 rows on 2026-11-27).
-- The table-level SELECT grant covers the new column, so no column grant is
-- needed for the bell to read it.
alter table public.notifications add column if not exists audience text not null default 'profile';
alter table public.notifications drop constraint if exists notifications_audience_chk;
alter table public.notifications add constraint notifications_audience_chk check (audience in ('profile', 'admin'));
create index if not exists notifications_user_audience_idx on public.notifications (user_id, audience, created_at desc);

create or replace function public.notify_staff(p_subject text, p_body text, p_link text default '/portal'::text)
 returns integer
 language sql
 security definer
 set search_path to 'public', 'auth'
as $function$
  with i as (
    insert into notifications (user_id, sender_name, sender_avatar, subject, body, link, audience)
    select u.id, 'Circuits.com', 'https://circuits.com/assets/favicon.png', p_subject, p_body, p_link, 'admin'
      from staff s join auth.users u on lower(u.email) = lower(s.email)
    returning 1)
  select count(*)::int from i;
$function$;

update public.notifications n set audience = 'admin'
  from auth.users u join public.staff st on lower(st.email) = lower(u.email)
 where u.id = n.user_id and n.audience <> 'admin'
   and n.subject ~ '^(New listing request:|Upgrade request:|New job post:|Recruit waiting for approval:|New profile confirmed:|New club page:|New project page:|New club keyword request:|New club (member|officer) to approve:|New project team member to approve:)';

-- 2026-12-11: clicks per company on Admin, Stats (Jake's short list, item 10).
-- Page views and clicks on website, phone, email, documents and quote
-- requests, per company, from profile_events. Staff only.
create or replace function public.admin_company_clicks(p_days int default 30)
returns table(slug text, name text, handle text, kind text, views bigint, website bigint, phone bigint, email bigint, docs bigint, quotes bigint)
language plpgsql stable security definer set search_path = public as $$
declare since timestamptz;
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  since := case when coalesce(p_days, 0) > 0 then now() - make_interval(days => p_days) else '-infinity'::timestamptz end;
  return query
    select c.slug, c.name, c.handle, c.kind,
           count(*) filter (where e.kind = 'view'),
           count(*) filter (where e.kind = 'website'),
           count(*) filter (where e.kind = 'phone'),
           count(*) filter (where e.kind = 'email'),
           count(*) filter (where e.kind = 'doc'),
           count(*) filter (where e.kind = 'rfq')
      from profile_events e join companies c on c.slug = e.company_slug
     where e.created_at >= since
     group by c.slug, c.name, c.handle, c.kind
     order by 5 desc, 6 desc, c.name
     limit 200;
end $$;
revoke execute on function public.admin_company_clicks(int) from public, anon;
grant execute on function public.admin_company_clicks(int) to authenticated;

-- 2026-12-13: the waiting counts behind Admin, To Review, for the red number
-- on the top-bar Admin button on every page. Staff only. The same rules the
-- Admin page counts by (admin.js reviewCounts).
create or replace function public.admin_review_counts()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object(
    'applications', (select count(*) from applications where status = 'Pending' and not is_club and not is_part),
    'upgrades', (select count(*) from upgrade_requests u where u.handled_at is null
                   and not exists (select 1 from companies c where c.slug = u.company_slug and c.kind = 'club')),
    'parts', (select count(*) from applications where status = 'Pending' and is_part and not is_club),
    'employment', (select count(*) from jobs where closed_at is null and paid_until is null)
                + (select count(*) from profiles where talent_listed and talent_status = 'Pending'),
    'clubapps', (select count(*) from companies where kind = 'club' and club_status = 'Pending'));
end $$;
revoke execute on function public.admin_review_counts() from public, anon;
grant execute on function public.admin_review_counts() to authenticated;
