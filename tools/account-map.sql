-- Account map (Jacob, 2026-12-21). Applied to circuits-com as account_map.
--
-- The Admin Activity tab draws a world map of where accounts are. Accounts
-- carry no country column, so admin.js places each one from what it has, in
-- this order: the address or location it typed, the country of the IP it
-- signs in from, its phone's country code, its website or email country
-- domain (.cn, .in, ...). Anything else counts as Unknown.
--
-- IP countries: the nightly screening-sync edge function (tools/edge-screening.ts)
-- downloads the public CC0 IP-to-country table (@ip-location-db/geo-whois-asn-country)
-- and matches only our own sign-in IPs against it, so no visitor's IP is sent
-- to any outside lookup service. Only the country is kept here.

create table if not exists public.ip_geo (
  ip text primary key,
  country text,              -- ISO 3166 alpha-2, null when the table has no range for it
  located_at timestamptz not null default now()
);
alter table public.ip_geo enable row level security;   -- no policies: service role and definer functions only

-- every sign-in IP we hold, per account, newest first
create or replace function public.account_ips() returns table (user_id uuid, ip text, seen timestamptz)
language sql stable security definer set search_path = public, auth as $$
  select s.user_id, host(s.ip), coalesce(s.refreshed_at, s.updated_at, s.created_at)
    from auth.sessions s where s.ip is not null
  union all
  select (a.payload->>'actor_id')::uuid, a.ip_address, a.created_at
    from auth.audit_log_entries a
   where coalesce(a.ip_address, '') <> '' and a.payload->>'actor_id' ~ '^[0-9a-f-]{36}$'
$$;
revoke execute on function public.account_ips() from public, anon, authenticated;

-- the edge function asks which IPs still need a country, then saves them
create or replace function public.ips_to_locate() returns setof text
language sql stable security definer set search_path = public as $$
  select distinct i.ip from account_ips() i where not exists (select 1 from ip_geo g where g.ip = i.ip)
$$;
revoke execute on function public.ips_to_locate() from public, anon, authenticated;

create or replace function public.save_ip_geo(p_rows jsonb) returns int
language sql security definer set search_path = public as $$
  with ins as (
    insert into ip_geo (ip, country)
    select r->>'ip', nullif(upper(r->>'country'), '') from jsonb_array_elements(p_rows) r
    on conflict (ip) do update set country = excluded.country, located_at = now()
    returning 1)
  select count(*)::int from ins
$$;
revoke execute on function public.save_ip_geo(jsonb) from public, anon, authenticated;

-- staff: one row per account, the raw clues; admin.js turns them into a country
create or replace function public.admin_account_map()
returns table (handle text, status text, place text, phone text, email_domain text, web_host text, ip_country text)
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  return query
  select p.handle, coalesce(f.status, 'clear'),
         nullif(concat_ws(', ', nullif(trim(p.location), ''), nullif(trim(c.address), '')), ''),
         coalesce(nullif(c.phone, ''), nullif(p.phone, '')),
         lower(split_part(u.email, '@', 2)), url_host(c.website),
         (select g.country from account_ips() i join ip_geo g on g.ip = i.ip
           where i.user_id = u.id and g.country is not null order by i.seen desc limit 1)
    from auth.users u
    left join profiles p on p.user_id = u.id
    left join account_flags f on f.user_id = u.id
    left join lateral (select co.address, co.phone, co.website from company_users cu join companies co on co.slug = cu.company_slug
                        where cu.user_id = u.id order by co.created_at limit 1) c on true;
end $$;
revoke execute on function public.admin_account_map() from public, anon;
grant execute on function public.admin_account_map() to authenticated;
