-- Where an account or company came from (2026-12-21). Applied to circuits-com as record_origin.
-- natural = signed up on the site (the default: no row), scraped = imported from research
-- (tools/import-ny-pcb.sql), manual = created by hand by the Circuits team. Staff only; the
-- admin shows an icon per row and staff can change it. A separate table, not a column on
-- companies, because fetchCompany reads companies with select('*') as anon.
create table if not exists public.record_origin (
  kind text not null check (kind in ('account', 'company')),
  ref text not null,                       -- user id for accounts, slug for companies
  origin text not null check (origin in ('natural', 'scraped', 'manual')),
  note text,
  set_by text,
  set_at timestamptz not null default now(),
  primary key (kind, ref)
);
alter table public.record_origin enable row level security;
drop policy if exists staff_all on public.record_origin;
create policy staff_all on public.record_origin for all to authenticated using (is_staff()) with check (is_staff());
revoke all on public.record_origin from anon;
grant select, insert, update, delete on public.record_origin to authenticated;

-- backfill: accounts that sign in from the same IP as staff, and the page staff built for RJS
insert into public.record_origin (kind, ref, origin, note, set_by)
select 'account', p.user_id::text, 'manual', 'Signs in from a staff IP', 'backfill'
  from public.profiles p where p.handle in ('alvexis', 'circuits')
on conflict do nothing;
insert into public.record_origin (kind, ref, origin, note, set_by)
values ('company', 'rjs-electronics-inc', 'manual', 'Page built by staff, no account', 'backfill')
on conflict do nothing;
