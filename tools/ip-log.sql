-- Account IP log (Jacob, 2026-12-21). Applied to circuits-com as ip_log.
--
-- auth.sessions rows go when someone signs out, and Supabase no longer keeps
-- an audit log in the database, so the map lost IPs over time and never saw a
-- sign-up's. This keeps one row per account per IP, for good:
--   * every sign-in and token refresh, by a trigger on auth.sessions;
--   * the sign-up itself, by log_signup_ip(), which the register form calls
--     right after signUp. The IP is read from the request headers on the
--     server, never from the body. It writes only for an account made in the
--     last 15 minutes that has no IP yet, so it cannot rewrite anyone else's.
-- account_ips() (account-map.sql) reads this table too, so the nightly
-- screening-sync job places each new IP on the map.

create table if not exists public.account_ip_log (
  user_id uuid not null references auth.users(id) on delete cascade,
  ip text not null,
  source text not null check (source in ('signup', 'session')),
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  hits int not null default 1,
  primary key (user_id, ip)
);
alter table public.account_ip_log enable row level security;
drop policy if exists staff_read on public.account_ip_log;
create policy staff_read on public.account_ip_log for select to authenticated using (is_staff());
revoke all on public.account_ip_log from anon;
grant select on public.account_ip_log to authenticated;

create or replace function public.note_ip(p_user uuid, p_ip text, p_source text) returns void
language sql security definer set search_path to 'public' as $$
  insert into account_ip_log (user_id, ip, source) values (p_user, p_ip, p_source)
  on conflict (user_id, ip) do update set last_seen = now(), hits = account_ip_log.hits + 1;
$$;
revoke execute on function public.note_ip(uuid, text, text) from public, anon, authenticated;

create or replace function public.log_session_ip() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  begin
    if new.ip is not null and new.user_id is not null
       and (tg_op = 'INSERT' or new.ip is distinct from old.ip) then
      perform note_ip(new.user_id, host(new.ip), 'session');
    end if;
  exception when others then
    raise warning 'log_session_ip: %', sqlerrm;   -- a sign-in never fails because of this
  end;
  return new;
end $$;
drop trigger if exists log_session_ip_trg on auth.sessions;
create trigger log_session_ip_trg after insert or update of ip on auth.sessions
  for each row execute function public.log_session_ip();

create or replace function public.log_signup_ip(p_user uuid) returns void
language plpgsql security definer set search_path to 'public', 'auth' as $$
declare h json; ip text;
begin
  h := nullif(current_setting('request.headers', true), '')::json;
  ip := coalesce(nullif(h->>'cf-connecting-ip', ''), nullif(trim(split_part(coalesce(h->>'x-forwarded-for', ''), ',', 1)), ''), nullif(h->>'x-real-ip', ''));
  if ip is null or ip !~ '^[0-9a-fA-F:.]{3,45}$' then return; end if;
  if not exists (select 1 from auth.users u where u.id = p_user and u.created_at > now() - interval '15 minutes') then return; end if;
  if exists (select 1 from account_ip_log l where l.user_id = p_user) then return; end if;
  perform note_ip(p_user, ip, 'signup');
end $$;
revoke execute on function public.log_signup_ip(uuid) from public;
grant execute on function public.log_signup_ip(uuid) to anon, authenticated;

-- what the sessions table still holds today
insert into public.account_ip_log (user_id, ip, source, first_seen, last_seen)
select s.user_id, host(s.ip), 'session', min(s.created_at), max(coalesce(s.refreshed_at, s.updated_at, s.created_at))
  from auth.sessions s where s.ip is not null and s.user_id is not null
 group by s.user_id, host(s.ip)
on conflict (user_id, ip) do nothing;
-- and what is left of the old auth audit log
insert into public.account_ip_log (user_id, ip, source, first_seen, last_seen)
select (a.payload->>'actor_id')::uuid, a.ip_address, 'session', min(a.created_at), max(a.created_at)
  from auth.audit_log_entries a
 where coalesce(a.ip_address, '') <> '' and a.payload->>'actor_id' ~ '^[0-9a-f-]{36}$'
   and exists (select 1 from auth.users u where u.id = (a.payload->>'actor_id')::uuid)
 group by 1, 2
on conflict (user_id, ip) do nothing;

-- the map reads the log as well as the live sessions
create or replace function public.account_ips() returns table (user_id uuid, ip text, seen timestamptz)
language sql stable security definer set search_path to 'public', 'auth' as $$
  select l.user_id, l.ip, l.last_seen from public.account_ip_log l
  union all
  select s.user_id, host(s.ip), coalesce(s.refreshed_at, s.updated_at, s.created_at)
    from auth.sessions s where s.ip is not null
$$;
revoke execute on function public.account_ips() from public, anon, authenticated;
