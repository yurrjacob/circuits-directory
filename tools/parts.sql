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
