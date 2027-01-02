-- Account records (Jacob, 2026-12-30). Applied to circuits-com as
-- account_records. Staff see, in Manage Accounts, every sign-in email an
-- account has had, every IP it signed in from (first and last seen, how
-- often) and what happened to it (security_log).

-- an email change is logged with the old and new address
create or replace function public.on_email_change()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  update profiles set email = lower(new.email) where user_id = new.id;
  if old.email is distinct from new.email then
    insert into security_log (actor, action, target, detail)
    values (coalesce(auth_email(), 'account owner'), 'email_change', new.id::text,
            jsonb_build_object('from', old.email, 'to', new.email));
  end if;
  perform notify_user(new.id, 'Your sign-in email changed',
    'Your Circuits.com sign-in email is now ' || new.email || '. If you did not make this change, reply through the Contact page right away.', '/contact');
  return new;
end $$;

create or replace function public.admin_account_record(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'auth' as $$
declare u auth.users%rowtype; keys text[];
begin
  if not is_staff() then raise exception 'staff only'; end if;
  select * into u from auth.users where id = p_user;
  if not found then return null; end if;
  keys := array[p_user::text] || coalesce((select array_agg(handle) from profiles where user_id = p_user and handle is not null), '{}')
       || coalesce((select array_agg(company_slug) from company_users where user_id = p_user), '{}');
  return jsonb_build_object(
    'email', u.email,
    'signed_up', u.created_at, 'confirmed', u.email_confirmed_at, 'last_sign_in', u.last_sign_in_at,
    'emails', coalesce((select jsonb_agg(jsonb_build_object('at', s.at, 'by', s.actor, 'from', s.detail->>'from', 'to', coalesce(s.detail->>'to', s.detail->>'email')) order by s.at desc)
                          from security_log s where s.action in ('email_change', 'admin_set_email') and s.target = any(keys)), '[]'),
    'ips', coalesce((select jsonb_agg(x order by x->>'last' desc) from (
              select jsonb_build_object('ip', i.ip, 'country', g.country, 'first', min(i.first_seen), 'last', max(i.last_seen), 'hits', sum(i.hits)) x
                from (select ip, first_seen, last_seen, hits from account_ip_log where user_id = p_user
                      union all select host(ip), created_at, coalesce(refreshed_at, updated_at, created_at), 1 from auth.sessions where user_id = p_user and ip is not null) i
                left join ip_geo g on g.ip = i.ip group by i.ip, g.country) y), '[]'),
    'events', coalesce((select jsonb_agg(jsonb_build_object('at', s.at, 'by', s.actor, 'action', s.action, 'detail', s.detail) order by s.at desc)
                          from (select * from security_log where target = any(keys) order by at desc limit 50) s), '[]'));
end $$;
revoke execute on function public.admin_account_record(uuid) from public, anon;
grant execute on function public.admin_account_record(uuid) to authenticated;

-- Upload many (2026-12-30): legal name, categories and a verification status
-- a staff member sets. Not shown publicly yet, so anon gets no grant; only
-- staff may change verification_status.
alter table public.companies add column if not exists legal_name text,
  add column if not exists categories text[],
  add column if not exists verification_status text;
create or replace function public.guard_verification_status()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if not is_staff() then
    new.verification_status := case when tg_op = 'UPDATE' then old.verification_status else null end;
  end if;
  return new;
end $$;
drop trigger if exists companies_verification_guard on public.companies;
create trigger companies_verification_guard before insert or update on public.companies
  for each row execute function public.guard_verification_status();
