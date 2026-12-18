-- 2026-12-13: Parts is its own platform (Jacob). A listing row is a Parts
-- Keyword when is_part is true: it shows on the Global Parts Directory
-- (/parts) and in Parts search, never in the Directory, and staff review it
-- under Admin, Parts Applications.
alter table public.applications add column if not exists is_part boolean not null default false;
grant select (is_part) on public.applications to anon, authenticated;
grant insert (is_part), update (is_part) on public.applications to authenticated;
create index if not exists applications_parts_live_idx on public.applications (keyword_norm)
  where is_part and status = 'Approved' and not paused;

-- A project page has no parts, and once filed a row stays on its platform:
-- website users cannot move it, staff and migrations can.
create or replace function public.applications_part_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.is_club then new.is_part := false; end if;
  if tg_op = 'UPDATE' and new.is_part is distinct from old.is_part
     and current_user in ('anon', 'authenticated') and not is_staff() then
    new.is_part := old.is_part;
  end if;
  return new;
end $$;
drop trigger if exists applications_part_guard_trg on public.applications;
create trigger applications_part_guard_trg before insert or update on public.applications
  for each row execute function public.applications_part_guard();

-- Directory reads leave parts out: search, the sitemap, the keyword
-- reminders and the Stats page's Directory counts.
do $$
declare f text; d text;
begin
  foreach f in array array['public.search_listing_ids(text)', 'public.sitemap_keywords_live()',
                           'public.admin_stats(integer)', 'public.account_has_keywords(uuid)'] loop
    d := pg_get_functiondef(f::regprocedure);
    if d ~ 'is_part' then continue; end if;
    d := replace(d, 'not a.is_club', 'not a.is_club and not a.is_part');
    d := replace(d, 'a.is_club = false', 'a.is_club = false and a.is_part = false');
    d := regexp_replace(d, '([^.])not is_club', '\1not is_club and not is_part', 'g');
    execute d;
  end loop;
end $$;

-- Staff hear about a parts request on its own, pointed at Parts Applications.
create or replace function public.notify_applications_batch()
returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
  -- staff adding live keywords (admin_add_keywords) is not a request
  if current_setting('circuits.admin_kw', true) = 'on' then return null; end if;
  for r in
    select i.company_slug, i.company, i.company_handle, bool_or(i.is_club) as club, bool_or(i.is_part) as part,
           count(*) as n,
           string_agg(coalesce(i.keyword, 'keyword'), ', ' order by i.keyword) as kws,
           string_agg(coalesce(i.keyword, 'keyword')
             || case when i.fee is not null then ' (' || i.fee || ')' else '' end, ', ' order by i.keyword) as kws_fee
      from inserted i
     group by i.company_slug, i.company, i.company_handle
  loop
    if r.club then
      perform notify_staff(
        'New club keyword request: ' || r.company || ' / ' || case when r.n = 1 then r.kws else r.n || ' keywords' end,
        r.company || case when r.company_handle is not null then ' (circuits.com/' || r.company_handle || ')' else '' end
          || ' asked to be listed under ' || r.kws || ' in Search Clubs. Approve or deny under Admin, Club Admin, Club Keywords.',
        '/portal#admin:clubkw');
    elsif r.part then
      perform notify_staff(
        'New parts request: ' || r.company || ' / ' || case when r.n = 1 then r.kws else r.n || ' parts' end,
        r.company || case when r.company_handle is not null then ' (circuits.com/' || r.company_handle || ')' else '' end
          || ' asked to list ' || r.kws || ' on the Global Parts Directory. Approve or deny under Admin, Parts Applications.',
        '/portal#admin:parts');
    else
      perform notify_staff(
        'New listing request: ' || r.company || ' / '
          || case when r.n = 1 then r.kws else r.n || ' keywords' end,
        r.company
          || case when r.company_handle is not null then ' (circuits.com/' || r.company_handle || ')' else '' end
          || ' asked for '
          || case when r.n = 1 then 'the ' || r.kws_fee || ' listing' else r.n || ' listings: ' || r.kws_fee end
          || '. Approve or deny ' || case when r.n = 1 then 'it' else 'them' end || ' in the Admin tab.',
        '/portal');
    end if;
  end loop;
  return null;
end $$;

-- The part numbers already listed as Directory keywords move to Parts.
-- "stm32" stays a Directory keyword: it names a chip family, not one part.
update public.applications set is_part = true
 where not is_club and status in ('Approved', 'Pending')
   and keyword in ('155F65-I', 'CR324CXDS', 'MGAA268002', 'TH4324SS', 'KYN28-12');

select public.refresh_sitemap_keywords();

-- circuits.com/parts is the Global Parts Directory, so no company can take it
insert into public.reserved_handles (name) values ('parts') on conflict do nothing;

-- ---- Staff add part numbers from Manage Accounts (Jacob, 2026-12-14) ---------
-- The Parts box on each account in Admin > Profiles > Manage Accounts adds
-- part numbers live, like the Directory Keywords box beside it. Matching is
-- on the part number with dashes, spaces and case ignored, and only against
-- the account's own parts: a part never collides with a Directory keyword. A
-- waiting part with the same number is made live instead of duplicated. The
-- owner gets one notice (and its email) naming what was added; the "new
-- parts request" staff alert stays quiet because circuits.admin_kw is on.
create or replace function public.admin_add_parts(p_user uuid, p_parts text[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare s text; c companies%rowtype; k text; pk text; added text[] := '{}'; skipped text[] := '{}'; pid uuid; lst text;
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  s := admin_ensure_page(p_user);
  select * into c from companies where slug = s;
  if c.kind = 'club' then raise exception 'projects do not list parts' using errcode = 'check_violation'; end if;
  perform set_config('circuits.admin_kw', 'on', true);
  for k in select distinct on (regexp_replace(lower(y), '[^a-z0-9]', '', 'g')) y
             from (select left(upper(regexp_replace(trim(x), '\s+', ' ', 'g')), 40) y from unnest(coalesce(p_parts, '{}')) x) t
            where length(regexp_replace(lower(y), '[^a-z0-9]', '', 'g')) >= 2 limit 25 loop
    pk := regexp_replace(lower(k), '[^a-z0-9]', '', 'g');
    if exists (select 1 from applications a where a.company_slug = s and a.is_part and a.status = 'Approved'
                and regexp_replace(lower(a.keyword), '[^a-z0-9]', '', 'g') = pk) then
      skipped := skipped || k; continue;
    end if;
    pid := null;
    select a.id into pid from applications a where a.company_slug = s and a.is_part and a.status = 'Pending'
       and regexp_replace(lower(a.keyword), '[^a-z0-9]', '', 'g') = pk limit 1;
    if pid is not null then
      update applications set status = 'Approved' where id = pid;
    else
      insert into applications (company, contact, email, phone, website, logo, keywords, keyword, status, terms, company_slug, company_handle, is_part, banner, badge)
      values (c.name, c.contact, c.email, c.phone, c.website, c.logo, array[k], k, 'Approved', true, s, c.handle, true, false, null);
    end if;
    added := added || k;
  end loop;
  perform set_config('circuits.admin_kw', 'off', true);
  if array_length(added, 1) > 0 then
    update companies set published = true where slug = s and not published;
    lst := array_to_string(added, ', ');
    perform notify_user(p_user,
      'Parts added to your listing: ' || case when array_length(added, 1) = 1 then lst else array_length(added, 1) || ' part numbers' end,
      'Circuits.com added ' || c.name || ' to the Global Parts Directory under ' || lst || '. ' ||
      case when array_length(added, 1) = 1 then 'It is' else 'They are' end ||
      ' live now: buyers searching ' || case when array_length(added, 1) = 1 then 'that part number' else 'those part numbers' end ||
      ' find your company. Manage your parts under Parts in your dashboard.',
      '/portal#parts');
  end if;
  insert into security_log (actor, action, target, detail)
  values (auth_email(), 'admin_add_parts', s, jsonb_build_object('added', to_jsonb(added), 'skipped', to_jsonb(skipped)));
  return jsonb_build_object('slug', s, 'added', to_jsonb(added), 'skipped', to_jsonb(skipped));
end $$;
revoke execute on function public.admin_add_parts(uuid, text[]) from public, anon;
grant execute on function public.admin_add_parts(uuid, text[]) to authenticated;

-- admin_add_keywords now only looks at Directory keywords, so a part number
-- with the same letters never blocks or approves a keyword. Patched in place.
do $do$
declare d text;
begin
  d := pg_get_functiondef('public.admin_add_keywords(uuid,text[])'::regprocedure);
  if position('not a.is_part' in d) = 0 then
    d := replace(d, 'a.keyword_norm = kn and a.status', 'a.keyword_norm = kn and not a.is_part and a.status');
    if position('not a.is_part' in d) = 0 then raise exception 'admin_add_keywords: anchor not found'; end if;
    execute d;
  end if;
end $do$;

-- ---- One request, keywords and parts together (2026-12-14) -----------------
-- Get Listed now has a Parts step under the keywords, and both go in one
-- insert. The staff alert grouped rows by company only, so a mixed request
-- read as "New parts request" listing the keywords too. Grouping by is_part
-- as well sends one "New listing request" and one "New parts request".
do $do$
declare d text;
begin
  d := pg_get_functiondef('public.notify_applications_batch'::regproc);
  if position('group by i.company_slug, i.company, i.company_handle, i.is_part' in d) = 0 then
    d := replace(d, 'group by i.company_slug, i.company, i.company_handle', 'group by i.company_slug, i.company, i.company_handle, i.is_part');
    if position('group by i.company_slug, i.company, i.company_handle, i.is_part' in d) = 0 then
      raise exception 'notify_applications_batch: anchor not found';
    end if;
    execute d;
  end if;
end $do$;

-- ---------------------------------------------------------------------------
-- Free caps (Jacob, 2026-12-18): a profile holds at most 10 Directory keywords
-- and 10 part numbers, and a project 10 project keywords, live and waiting
-- together. The 11th is refused for an owner (free_limit_keywords,
-- free_limit_parts, free_limit_project); the pages point to /portal#upgrades.
-- Staff can still add past the cap from Manage Accounts.
create or replace function public.guard_application_insert()
 returns trigger language plpgsql security definer set search_path to 'public'
as $function$
declare n int;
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
  if new.company_slug is not null then
    select count(*) into n from applications a
     where a.company_slug = new.company_slug and a.status in ('Pending', 'Approved')
       and coalesce(a.is_part, false) = coalesce(new.is_part, false);
    if n >= 10 then
      raise exception 'free_limit_%', case when new.is_part then 'parts' when new.is_club then 'project' else 'keywords' end
        using errcode = 'check_violation', hint = 'Free listings stop at 10. More are on the Upgrades tab: /portal#upgrades';
    end if;
  end if;
  new.status          := 'Pending';
  new.listing_price   := null;
  new.banner_price    := null;
  new.badge_price     := null;
  new.fee             := null;
  new.locked_position := null;
  new.paused          := false;
  return new;
end $function$;
