-- Staff emails with the facts to decide on (Jacob, 2026-12-25). Applied to
-- circuits-com as staff_emails.
--
-- Listing requests, new confirmed profiles and jailings used to say only who
-- and what. Each now carries the account's facts (staff_account_facts): its
-- safety score and top reasons, sign-in email, when it signed up, website,
-- location, sign-in countries, live and waiting keywords, and any sanctions note. Listing
-- requests list one keyword per line, say whether it is a company's first
-- listing, and link straight to the To Review tab that holds it. A jailing
-- says why and who jailed it. Bodies use blank lines for paragraphs and
-- single newlines for lines; edge-notify renders both.

create or replace function public.staff_account_facts(p_user uuid, p_slug text default null)
returns text language plpgsql stable security definer set search_path to 'public', 'auth' as $$
declare u record; f record; c record; live int; waiting int; ips text; lines text[] := '{}';
begin
  select email, created_at, email_confirmed_at into u from auth.users where id = p_user;
  select score, status, reasons, sanctions into f from account_flags where user_id = p_user;
  select co.slug, co.website, co.address into c from companies co
   where co.slug = coalesce(p_slug, (select cu.company_slug from company_users cu join companies x on x.slug = cu.company_slug
                                      where cu.user_id = p_user and x.kind is distinct from 'club' order by x.created_at limit 1));
  if f.score is not null then
    lines := lines || ('Safety score: ' || (100 - f.score) || ' of 100 ('
      || case when f.status = 'jailed' then 'jailed' when f.score >= 40 then 'watch' when f.score > 0 then 'low flags' else 'clear' end || ')'
      || coalesce(' - ' || nullif(array_to_string((f.reasons)[1:3], '; '), ''), ''));
  else
    lines := lines || 'Safety score: not scored yet'::text;
  end if;
  if f.sanctions is not null then lines := lines || ('Sanctions: ' || f.sanctions); end if;
  if u.email is not null then
    lines := lines || ('Sign-in email: ' || u.email || case when u.email_confirmed_at is null then ' (not confirmed)' else '' end);
    lines := lines || ('Signed up: ' || to_char(u.created_at at time zone 'UTC', 'Mon DD, YYYY HH24:MI') || ' UTC');
  end if;
  select string_agg(cc || case when n > 1 then ' (' || n || ' IPs)' else '' end, ', ' order by n desc, cc) into ips
    from (select coalesce(g.country, 'not placed yet') cc, count(distinct a.ip) n from account_ips() a
            left join ip_geo g on g.ip = a.ip where a.user_id = p_user group by 1) x;
  if ips is not null then lines := lines || ('Signs in from: ' || ips); end if;
  if c.slug is not null then
    if nullif(btrim(c.website), '') is not null then lines := lines || ('Website: ' || btrim(c.website)); end if;
    if nullif(btrim(c.address), '') is not null then lines := lines || ('Location: ' || btrim(c.address)); end if;
    select count(*) filter (where status = 'Approved'), count(*) filter (where status = 'Pending') into live, waiting
      from applications where company_slug = c.slug and not is_part and not coalesce(is_club, false);
    lines := lines || ('Keywords: ' || live || ' live, ' || waiting || ' waiting');
  end if;
  return array_to_string(lines, E'\n');
end $$;
revoke execute on function public.staff_account_facts(uuid, text) from public, anon, authenticated;

create or replace function public.notify_applications_batch()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare r record; owner uuid; is_first boolean; facts text; who text;
begin
  if current_setting('circuits.admin_kw', true) = 'on' then return null; end if;
  for r in
    select i.company_slug, i.company, i.company_handle, bool_or(i.is_club) as club, bool_or(i.is_part) as part,
           count(*) as n,
           string_agg('- ' || coalesce(i.keyword, 'keyword')
             || case when i.fee is not null then ' (' || i.fee || ')' else '' end
             || case when i.banner then ', banner' else '' end
             || case when i.badge is not null then ', badge' else '' end, E'\n' order by i.keyword) as list
      from inserted i
     group by i.company_slug, i.company, i.company_handle, i.is_part
  loop
    select cu.user_id into owner from company_users cu where cu.company_slug = r.company_slug order by cu.user_id limit 1;
    facts := coalesce(staff_account_facts(owner, r.company_slug), 'No account behind this page.');
    who := r.company || coalesce(' (circuits.com/' || r.company_handle || ')', '');
    if r.club then
      perform notify_staff('New project keyword request: ' || r.company || ', ' || r.n || ' keyword' || case when r.n = 1 then '' else 's' end,
        who || ' asked for ' || r.n || ' project keyword' || case when r.n = 1 then '' else 's' end || ':' || E'\n' || r.list
          || E'\n\n' || facts || E'\n\n' || 'Approve or deny in To Review, Projects.',
        '/portal#admin:clubapps');
    elsif r.part then
      perform notify_staff('New parts request: ' || r.company || ', ' || r.n || ' part' || case when r.n = 1 then '' else 's' end,
        who || ' asked to list ' || r.n || ' part number' || case when r.n = 1 then '' else 's' end || ':' || E'\n' || r.list
          || E'\n\n' || facts || E'\n\n' || 'Approve or deny in To Review, Parts.',
        '/portal#admin:parts');
    else
      is_first := not exists (select 1 from applications a where a.company_slug = r.company_slug and a.status = 'Approved'
                            and not a.is_part and not coalesce(a.is_club, false));
      perform notify_staff('New listing request: ' || r.company || ', ' || r.n || ' keyword' || case when r.n = 1 then '' else 's' end
          || case when is_first then ' (first listing)' else ' (adds to live listing)' end,
        who || ' asked for ' || r.n || ' keyword' || case when r.n = 1 then '' else 's' end || ':' || E'\n' || r.list
          || E'\n\n' || facts || E'\n\n'
          || 'Approve or deny in To Review, ' || case when is_first then 'New listings' else 'Keywords' end || '.',
        '/portal#admin:' || case when is_first then 'applications' else 'rkw' end);
    end if;
  end loop;
  return null;
end $$;

create or replace function public.notify_profile_confirmed()
returns trigger language plpgsql security definer set search_path to 'public', 'auth' as $$
declare p profiles%rowtype;
begin
  if old.email_confirmed_at is not null or new.email_confirmed_at is null then return new; end if;
  select * into p from profiles where user_id = new.id;
  perform notify_staff('New profile confirmed: ' || coalesce(nullif(p.display_name, ''), p.handle, new.email),
    coalesce(nullif(p.display_name, ''), 'Someone') || ' created a profile' ||
    coalesce(' at circuits.com/' || p.handle, '') || ' and confirmed the email address.'
    || E'\n\n' || staff_account_facts(new.id),
    '/portal#admin:companies');
  return new;
end $$;

do $$ declare d text := pg_get_functiondef('public.jail_account(uuid, text, text)'::regprocedure);
begin
  d := replace(d, $a$coalesce(h, 'An account') || ' was put in jail and is hidden until staff look at it.' || E'\n\n' || p_reason,
      '/portal#admin');$a$,
    $a$coalesce(h, 'An account') || ' was put in jail and is hidden until staff look at it.'
        || E'\n\n' || 'Why: ' || coalesce(nullif(btrim(p_reason), ''), 'no reason given')
        || E'\n' || 'Jailed by: ' || case when by_staff then coalesce(p_actor, 'staff') else 'the safety score' end
        || E'\n\n' || staff_account_facts(p_user),
      case when by_staff then '/portal#admin:jail' else '/portal#admin:rjail' end);$a$);
  if d not like '%Jailed by:%' then raise exception 'jail_account text not found'; end if;
  execute d;
end $$;

-- Manage Accounts, Login: each sign-in IP with its country (staff only).
create or replace function public.admin_account_ips(p_user uuid)
returns table(ip text, country text, seen timestamptz) language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not is_staff() then raise exception 'staff only'; end if;
  return query select a.ip, g.country, max(a.seen) from account_ips() a left join ip_geo g on g.ip = a.ip
    where a.user_id = p_user group by a.ip, g.country order by max(a.seen) desc limit 20;
end $$;
revoke execute on function public.admin_account_ips(uuid) from public, anon;
grant execute on function public.admin_account_ips(uuid) to authenticated;

-- Directory lists (2026-12-25): each account's sign-in countries, most used
-- first, for a flag beside its name; and every sign-in IP it shares with
-- another account, with who else uses it, for Jail. Staff only.
create or replace function public.admin_account_geo()
returns table(user_id uuid, countries text[], shared jsonb)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not is_staff() then raise exception 'staff only'; end if;
  return query
  with ips as (select distinct a.user_id, a.ip from account_ips() a),
  geo as (select i.user_id, i.ip, g.country from ips i left join ip_geo g on g.ip = i.ip),
  multi as (select ip from ips group by ip having count(distinct ips.user_id) > 1),
  sh as (
    select g.user_id, jsonb_agg(jsonb_build_object('ip', g.ip, 'country', g.country,
             'others', (select jsonb_agg(coalesce(p.handle, o.user_id::text) order by p.handle)
                          from ips o left join profiles p on p.user_id = o.user_id
                         where o.ip = g.ip and o.user_id <> g.user_id)) order by g.ip) shared
      from geo g where g.ip in (select ip from multi) group by g.user_id),
  cc as (select g.user_id, array_agg(g.country order by n desc, g.country) countries
           from (select geo.user_id, geo.country, count(*) n from geo where geo.country is not null group by 1, 2) g group by g.user_id)
  select coalesce(cc.user_id, sh.user_id), coalesce(cc.countries, '{}'), coalesce(sh.shared, '[]'::jsonb)
    from cc full join sh on sh.user_id = cc.user_id;
end $$;
revoke execute on function public.admin_account_geo() from public, anon;
grant execute on function public.admin_account_geo() to authenticated;

-- Imports send staff one summary (Jacob, 2026-12-30). Upload many calls
-- admin_bulk_start() first: while the window is open, notify_staff collects
-- each alert (new profile confirmed, page held, listing request ...) instead
-- of emailing it. admin_bulk_end() sends one notice with the upload's result
-- and the collected alerts. The window closes by itself after 20 minutes, so
-- a closed tab cannot keep alerts quiet; what it held goes out with the next end.
create table if not exists public.staff_quiet (id int primary key default 1 check (id = 1), until timestamptz, items jsonb not null default '[]');
alter table public.staff_quiet enable row level security;
insert into public.staff_quiet (id) values (1) on conflict do nothing;

create or replace function public.notify_staff(p_subject text, p_body text, p_link text default '/portal')
returns integer language plpgsql security definer set search_path to 'public', 'auth' as $$
declare n int;
begin
  update staff_quiet set items = items || jsonb_build_array(p_subject) where id = 1 and until > now();
  if found then return 0; end if;
  insert into notifications (user_id, sender_name, sender_avatar, subject, body, link, audience)
  select u.id, 'Circuits.com', 'https://circuits.com/assets/favicon.png', p_subject, p_body, p_link, 'admin'
    from staff s join auth.users u on lower(u.email) = lower(s.email);
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.admin_bulk_start()
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not is_staff() then raise exception 'staff only'; end if;
  update staff_quiet set until = now() + interval '20 minutes' where id = 1;
end $$;

create or replace function public.admin_bulk_end(p_subject text, p_body text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare its jsonb; lines text;
begin
  if not is_staff() then raise exception 'staff only'; end if;
  select items into its from staff_quiet where id = 1 for update;
  update staff_quiet set until = null, items = '[]' where id = 1;
  select string_agg('- ' || subj || case when n > 1 then ' (' || n || ')' else '' end, E'\n' order by first)
    into lines from (select x subj, count(*) n, min(o) first from jsonb_array_elements_text(its) with ordinality t(x, o) group by x) y;
  perform notify_staff(p_subject, p_body || coalesce(E'\n\nWhile it ran (' || jsonb_array_length(its) || ' alerts held):' || E'\n' || lines, ''), '/portal#admin:companies');
end $$;
revoke execute on function public.admin_bulk_start() from public, anon;
revoke execute on function public.admin_bulk_end(text, text) from public, anon;
grant execute on function public.admin_bulk_start() to authenticated;
grant execute on function public.admin_bulk_end(text, text) to authenticated;
