-- Safety score: V.6 collection checks (Jacob, 2026-12-22). Applied to
-- circuits-com as safety_checks. SAFETY.md describes the whole protocol.
--
-- The PCB Assembly Collection Prompt V.6 rejects a company with no official
-- website, a website that does not load, or no U.S. location, and removes
-- duplicates. The safety score (bot_signals) now counts the same things for
-- every account that runs a company page:
--   No company website                               +10
--   Website does not load (nightly check)            +20
--   Same website as another company's page           +15
--   Signs in only from outside the U.S.              +10
-- The staff-facing name is "safety score"; the scale is unchanged (0 clean,
-- 70 or more jails).

-- websites the nightly screening-sync edge function fetched
create table if not exists public.site_checks (
  host text primary key,
  ok boolean not null,
  status int,
  checked_at timestamptz not null default now());
alter table public.site_checks enable row level security;   -- no policies: functions only

create or replace function public.sites_to_check() returns setof text
language sql stable security definer set search_path = public as $$
  select distinct url_host(website) from companies where url_host(website) is not null
  except
  select host from site_checks where checked_at > now() - interval '20 hours';
$$;
revoke execute on function public.sites_to_check() from public, anon, authenticated;

create or replace function public.save_site_checks(p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into site_checks (host, ok, status, checked_at)
  select lower(r->>'host'), (r->>'ok')::boolean, nullif(r->>'status', '')::int, now() from jsonb_array_elements(p_rows) r
   where coalesce(r->>'host', '') <> ''
  on conflict (host) do update set ok = excluded.ok, status = excluded.status, checked_at = now();
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.save_site_checks(jsonb) from public, anon, authenticated;

-- Applied so far (2026-12-22), as safety_checks_sites, safety_checks_sites_fails
-- and safety_checks_pages_base:
--   site_checks gains fails int (a site counts as down after two failed nights);
--   save_site_checks resets fails on success and adds one on failure.
--   page_flags: one row per page with no account (imports, staff-made pages).
--   site_signals(slugs): the four V.6 website checks above, for accounts and pages.
--   page_sanctions_check(slug): sanctions_check for one page.
--   sanctions_check and page_sanctions_check: an exact name match whose list
--   entry is in another country, on a page giving a U.S. address, is a review,
--   not a hold (Z-AXIS Inc., Phelps NY vs "Z AXIS LLC", RU).
-- Switched on 2026-12-22 as safety_checks_on:
--   bot_signals takes the V.6 checks via site_signals, plus "Signs in only from
--   outside the U.S." (ip_geo of the account's sign-in IPs); they never lift a
--   score that was under 70 past 69, so they cannot jail on their own.
--   rescore_account's jail reason reads "Safety score N".
--   rescore_page(slug) / rescore_pages(): page_flags for pages with no account;
--   a new sanctions hold suspends the page, logs hold_page and alerts staff.
--   rescore_trg rescores a saved page with no account; a new trigger
--   rescore_company_ins runs it on insert. Cron rescore-accounts runs
--   rescore_all() then rescore_pages() at 06:13 UTC.
--   admin_bot_scores adds page scores (status 'page'); admin_flagged_pages
--   feeds Directory > Jail.
-- First run: 94 accounts and 31 pages rescored, nobody newly jailed or held.

-- Flipped 2026-12-23 as safety_score_flip: staff now see the safety score as
-- 100 minus the warning points (100 clean, 30 or below jailed). The rules and
-- the stored score stay in points; rescore_account's jail reason now reads
-- "Safety score N of 100" with N = 100 - points. admin.js safe() flips the rest.
