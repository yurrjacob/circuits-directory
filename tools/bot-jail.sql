-- Bot score and jail (Jacob, 2026-12-21). Applied to circuits-com as bot_jail, jail_suspension_bridge and bot_jail_go_live.
--
-- Every account gets a bot score 0..100 with its reasons. 70 or more puts it
-- in jail: the profile and every company it owns are suspended (hidden from
-- the public, out of search and the sitemap, no edits), staff get an alert,
-- and only staff release it. 40..69 is the watch list (live, flagged in
-- Admin). Anything above 0, or a sanctions hit, shows in the Admin Jail tab.
--
-- Signals and points (from the 2026-12-21 user scan):
--   throwaway email: domain on the disposable list, or two or more accounts
--     with auto-generated addresses (word + digits) on one unknown domain  70
--   auto-generated address alone at an unknown mail service               40
--   AI-agent mail service (grokbot, agentmail)                            40
--   shares a mailbox (the part before +) or an IP with other accounts     25
--   links in its text to sites that are not its own                15 each, max 30
--   generic name (john, test, ...)                                        15
--   company email domain does not match the company website               10
--   company still empty after 7 days                                      10
-- and how the sign-up went:
--   filled the hidden honeypot field                                      70
--   sign-up form filled in under 8 seconds                                40
--   signed up without the site's form (API directly; once the form sends it) 30
--   confirmed the email under 10 seconds after signing up                 30
--   one of 3+ sign-ups from the same company domain within an hour       20
--   never confirmed the email after 48 hours                              15
-- Staff accounts always score 0. A released account is not jailed again
-- unless its score rises above the score it was released at.

create extension if not exists pg_trgm with schema extensions;

create table if not exists public.email_domains (
  domain text primary key,
  kind text not null check (kind in ('disposable', 'agent')),
  source text not null default 'staff',
  added_at timestamptz not null default now());
alter table public.email_domains enable row level security;   -- no policies: functions only

create table if not exists public.account_flags (
  user_id uuid primary key references auth.users(id) on delete cascade,
  score int not null default 0,
  reasons text[] not null default '{}',
  sanctions text,
  sanctions_hold boolean not null default false,
  status text not null default 'clear' check (status in ('clear', 'flagged', 'watch', 'jailed', 'released')),
  released_score int,
  jailed_at timestamptz,
  jailed_slugs text[] not null default '{}',
  profile_jailed boolean not null default false,
  checked_at timestamptz not null default now());
alter table public.account_flags enable row level security;

-- host of a url, without scheme, www. or path
create or replace function public.url_host(u text) returns text language sql immutable as $$
  select nullif(regexp_replace(split_part(split_part(split_part(regexp_replace(lower(trim(coalesce(u, ''))), '^[a-z]+://', ''), '/', 1), '?', 1), ':', 1), '^www\.', ''), '')
$$;

-- ---- sanctions --------------------------------------------------------------
-- The U.S. Consolidated Screening List (trade.gov: Treasury SDN and other
-- OFAC lists, Commerce Entity, Denied Persons, Unverified and Military End
-- User lists, State lists), entities only, one row per name and alias.
-- Loaded nightly by the screening-sync edge function (tools/edge-screening.ts).
create table if not exists public.restricted_names (
  id bigserial primary key,
  party_id text not null,
  source text not null,
  name text not null,
  norm text not null,
  countries text,
  loaded_at timestamptz not null default now());
create index if not exists restricted_names_norm_trgm on public.restricted_names using gin (norm extensions.gin_trgm_ops);
alter table public.restricted_names enable row level security;

-- the distinctive part of a company name, for matching: legal suffixes,
-- trade words (electronics, technology, ...) and city names removed, so
-- "Galax" is compared with "GALAX TRADING" and not "XYZ TRADING"
create or replace function public.norm_company(s text) returns text language sql immutable as $$
  select trim(regexp_replace(regexp_replace(regexp_replace(lower(coalesce(s, '')), '[^a-z0-9 ]', ' ', 'g'),
    '\m(co|company|corp|corporation|inc|incorporated|ltd|limited|llc|plc|gmbh|ag|sa|srl|bv|pte|pvt|private|jsc|ojsc|cjsc|pjsc|llp|lp|oy|ab|as|kk|the|of|and'
    '|electronic|electronics|electrical|electric|technology|technologies|tech|semiconductor|semiconductors|circuit|circuits|component|components'
    '|industrial|industries|industry|international|intl|trading|trade|group|holding|holdings|system|systems|solution|solutions|enterprise|enterprises'
    '|global|manufacturing|power|science|sciences|engineering|import|export|development|research|institute|com|net|ai|www'
    '|shenzhen|hong|kong|hk|beijing|shanghai|guangzhou|dongguan|china|moscow|russia|iran|tehran)\M', ' ', 'g'),
    '\s+', ' ', 'g'))
$$;

-- loaded in batches by the edge function (the list is too big for one
-- request), each tagged with its run; finish_restricted_load() swaps the new
-- run in and keeps the old list if the new one looks truncated
alter table public.restricted_names add column if not exists run text not null default '';
create or replace function public.load_restricted_names(p_rows jsonb, p_run text) returns int
language plpgsql security definer set search_path = public, extensions as $$
declare n int;
begin
  insert into restricted_names (party_id, source, name, norm, countries, run)
  select r->>'id', r->>'source', r->>'name', norm_company(r->>'name'), r->>'countries', p_run
    from jsonb_array_elements(p_rows) r
   where length(norm_company(r->>'name')) >= 4;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.load_restricted_names(jsonb, text) from public, anon, authenticated;
create or replace function public.finish_restricted_load(p_run text) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  select count(*) into n from restricted_names where run = p_run;
  if n < 1000 then
    delete from restricted_names where run = p_run;
    raise exception 'screening list looks truncated (% names); kept the previous list', n;
  end if;
  delete from restricted_names where run <> p_run;
  return n;
end $$;
revoke execute on function public.finish_restricted_load(text) from public, anon, authenticated;

create or replace function public.load_disposable_domains(p_domains text[]) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if cardinality(p_domains) < 1000 then raise exception 'domain list looks truncated'; end if;
  insert into email_domains (domain, kind, source)
  select distinct lower(trim(d)), 'disposable', 'disposable-email-domains'
    from unnest(p_domains) d where trim(d) ~ '^[a-z0-9.-]+\.[a-z]{2,}$'
  on conflict (domain) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.load_disposable_domains(text[]) from public, anon, authenticated;

-- Terms 7a places (hold) and Russia / Belarus (review only, Jacob 2026-12-21).
-- Mirrors SANCTION_PLACES in admin.js. Returns 'hold: ...', 'review: ...' or null.
create or replace function public.sanctions_check(p_user uuid) returns text
language plpgsql stable security definer set search_path = public, auth, extensions as $$
declare hold text[] := '{}'; rev text[] := '{}'; c record; m record; em text; core text;
  places constant text[][] := array[
    ['Cuba', '\m(cuba|havana)\M', 'cu', '53', 'hold'],
    ['Iran', '\m(iran|tehran|isfahan|mashhad|tabriz|shiraz)\M', 'ir', '98', 'hold'],
    ['North Korea', '\m(north\s+korea|dprk|pyongyang)\M', 'kp', '850', 'hold'],
    ['Syria', '\m(syria|damascus|aleppo|homs|latakia)\M', 'sy', '963', 'hold'],
    ['Crimea', '\m(crimea|sevastopol|simferopol|yalta|kerch)\M', '', '', 'hold'],
    ['Donetsk', '\mdonetsk\M', '', '', 'hold'],
    ['Luhansk', '\m(luhansk|lugansk)\M', '', '', 'hold'],
    ['Russia', '\m(russia|russian\s+federation|moscow|st\.?\s*petersburg|novosibirsk|yekaterinburg)\M', 'ru', '7', 'review'],
    ['Belarus', '\m(belarus|minsk)\M', 'by', '375', 'review']];
  i int; tlds text[]; phone text; why text;
begin
  select lower(email) into em from auth.users where id = p_user;
  if exists (select 1 from staff s where lower(s.email) = em) then return null; end if;
  for c in select co.* from company_users cu join companies co on co.slug = cu.company_slug where cu.user_id = p_user loop
    tlds := array[substring(url_host(c.website) from '\.([a-z]{2,})$'), substring(split_part(coalesce(c.email, em), '@', 2) from '\.([a-z]{2,})$')];
    phone := regexp_replace(coalesce(c.phone, ''), '[^\d+]', '', 'g');
    phone := case when phone like '+%' then substr(phone, 2) when phone like '00%' then substr(phone, 3) else '' end;
    for i in 1 .. array_length(places, 1) loop
      why := null;
      if coalesce(c.address, '') ~* places[i][2] then why := 'address mentions ' || places[i][1];
      elsif places[i][3] <> '' and places[i][3] = any(tlds) then why := '.' || places[i][3] || ' web or email address';
      elsif places[i][4] <> '' and phone <> '' and phone like places[i][4] || '%'
            and not (places[i][4] = '7' and phone ~ '^7[67]') then why := 'phone code +' || places[i][4];   -- +76/+77 is Kazakhstan
      end if;
      if why is not null then
        if places[i][5] = 'hold' then hold := hold || (c.name || ': ' || why); else rev := rev || (c.name || ': ' || why); end if;
      end if;
    end loop;
    -- the U.S. restricted-party lists, on the distinctive part of the name:
    -- an exact match of 6+ letters holds, a close one asks staff to look
    core := norm_company(c.name);
    if length(core) >= 4 then
      select r.name, r.source, extensions.similarity(r.norm, core) sim into m
        from restricted_names r where r.norm operator(extensions.%) core
       order by 3 desc limit 1;
      if found and m.sim = 1 and length(core) >= 6 then hold := hold || (c.name || ' matches "' || m.name || '" (' || m.source || ')');
      elsif found and m.sim >= 0.75 then rev := rev || (c.name || ' resembles "' || m.name || '" (' || m.source || ')');
      end if;
    end if;
  end loop;
  if cardinality(hold) > 0 then return 'hold: ' || array_to_string(hold || rev, '; '); end if;
  if cardinality(rev) > 0 then return 'review: ' || array_to_string(rev, '; '); end if;
  return null;
end $$;
revoke execute on function public.sanctions_check(uuid) from public, anon, authenticated;

-- ---- the score --------------------------------------------------------------
create or replace function public.bot_signals(p_user uuid, out score int, out reasons text[])
language plpgsql stable security definer set search_path = public, auth as $$
declare em text; lp text; dom text; dk text; nm text; n int; hosts text[]; own text[];
  free_mail constant text[] := array['gmail.com','googlemail.com','outlook.com','hotmail.com','live.com','msn.com',
    'yahoo.com','ymail.com','icloud.com','me.com','mac.com','aol.com','proton.me','protonmail.com','pm.me','qq.com',
    '163.com','126.com','yeah.net','foxmail.com','sina.com','aliyun.com','yandex.ru','yandex.com','mail.ru','gmx.com',
    'gmx.de','gmx.net','web.de','zoho.com','hey.com','fastmail.com','naver.com','daum.net','rediffmail.com'];
  socials constant text[] := array['linkedin.com','facebook.com','x.com','twitter.com','youtube.com','instagram.com','github.com','circuits.com','wa.me','t.me'];
  gen boolean; uc record;
begin
  score := 0; reasons := '{}';
  select lower(u.email) into em from auth.users u where u.id = p_user;
  if em is null or exists (select 1 from staff s where lower(s.email) = em) then return; end if;
  lp := split_part(em, '@', 1); dom := split_part(em, '@', 2);
  select string_agg(nullif(trim(display_name), ''), '') into nm from profiles where user_id = p_user;
  select coalesce(array_agg(distinct url_host(co.website)) filter (where url_host(co.website) is not null), '{}') into own
    from company_users cu join companies co on co.slug = cu.company_slug where cu.user_id = p_user;

  select d.kind into dk from email_domains d where dom = d.domain or dom like '%.' || d.domain order by length(d.domain) desc limit 1;
  gen := lp ~ '^[a-z]{3,9}[0-9]{3,6}$' and dom <> all(free_mail) and dom <> all(own);
  if dk = 'disposable' then
    score := score + 70; reasons := reasons || ('Throwaway email domain ' || dom);
  elsif gen and (select count(*) from auth.users u where lower(split_part(u.email, '@', 2)) = dom
                   and lower(split_part(u.email, '@', 1)) ~ '^[a-z]{3,9}[0-9]{3,6}$') >= 2 then
    score := score + 70; reasons := reasons || ('Throwaway email: several auto-generated addresses at ' || dom);
  elsif gen then
    score := score + 40; reasons := reasons || ('Auto-generated address at an unknown mail service (' || dom || ')');
  elsif dk = 'agent' then
    score := score + 40; reasons := reasons || ('AI-agent mail service ' || dom);
  end if;

  select count(*) into n from auth.users u
   where u.id <> p_user and lower(split_part(u.email, '@', 2)) = dom
     and regexp_replace(lower(split_part(u.email, '@', 1)), '\+.*$', '') = regexp_replace(lp, '\+.*$', '');
  if n > 0 then
    score := score + 25; reasons := reasons || ('Shares a mailbox with ' || n || ' other account' || case when n > 1 then 's' else '' end);
  else
    with mine as (select host(ip) ip from auth.sessions where user_id = p_user and ip is not null
                  union select ip_address from auth.audit_log_entries where payload ->> 'actor_id' = p_user::text and ip_address <> '')
    select count(distinct o.uid) into n from mine
      join (select s.user_id uid, host(s.ip) ip from auth.sessions s where s.ip is not null
            union select (a.payload ->> 'actor_id')::uuid, a.ip_address from auth.audit_log_entries a
             where a.ip_address <> '' and a.payload ->> 'actor_id' ~ '^[0-9a-f-]{36}$') o on o.ip = mine.ip
     where o.uid <> p_user and not exists (select 1 from auth.users su join staff s on lower(s.email) = lower(su.email) where su.id = o.uid);
    if n >= 2 then score := score + 25; reasons := reasons || ('Signed in from the same IP as ' || n || ' other accounts'); end if;
  end if;

  select coalesce(array_agg(distinct h), '{}') into hosts from (
    select url_host(m[1]) h from company_users cu join companies co on co.slug = cu.company_slug,
      regexp_matches(coalesce(co.description, '') || ' ' || coalesce(co.tagline, '') || ' ' || coalesce(co.other_link, ''),
                     '((?:https?://|www\.)[^\s<>"'')]+)', 'gi') m
     where cu.user_id = p_user
    union all
    select url_host(m[1]) from profiles p, regexp_matches(coalesce(p.bio, ''), '((?:https?://|www\.)[^\s<>"'')]+)', 'gi') m
     where p.user_id = p_user) x
   where h is not null and h <> all(own) and not exists (select 1 from unnest(socials) s where h = s or h like '%.' || s);
  if cardinality(hosts) > 0 then
    score := score + least(30, 15 * cardinality(hosts));
    reasons := reasons || ('Links to other sites: ' || array_to_string(hosts[1:3], ', '));
  end if;

  if lower(coalesce(nm, '')) ~ '^(john|johnny|johnny t|joe|jane|jace|test|testing|test ?account|user|admin|asdf|abc|ricky|ronald)$' then
    score := score + 15; reasons := reasons || ('Generic name "' || nm || '"');
  end if;

  if dom <> all(free_mail) and dk is null and not gen and cardinality(own) > 0
     and not exists (select 1 from unnest(own) o where dom = o or dom like '%.' || o or o like '%.' || dom) then
    score := score + 10; reasons := reasons || ('Email domain ' || dom || ' does not match website ' || own[1]);
  end if;

  if exists (select 1 from company_users cu join companies co on co.slug = cu.company_slug
              where cu.user_id = p_user and coalesce(trim(co.description), '') = '' and co.website is null
                and co.created_at < now() - interval '7 days') then
    score := score + 10; reasons := reasons || 'Company page still empty after 7 days'::text;
  end if;

  -- how the sign-up itself went (Jacob, 2026-12-21). The register page sends
  -- form_ms, how long the form was open; a script posting to the auth API
  -- directly sends nothing. The 2026-12 bots confirmed their email in 5 to 6
  -- seconds; the fastest person on record took 14.
  select u.created_at, u.email_confirmed_at, u.raw_user_meta_data into uc from auth.users u where u.id = p_user;
  if coalesce(uc.raw_user_meta_data ->> 'hp', '') <> '' then
    score := score + 70; reasons := reasons || 'Filled the hidden honeypot field on the sign-up form'::text;
  end if;
  -- "no form_ms" counts only once the deployed form has started sending it,
  -- so accounts from before the deploy are never marked for its absence
  if coalesce(uc.raw_user_meta_data ->> 'invited_by_staff', '') = ''
     and exists (select 1 from auth.users f where f.raw_user_meta_data ? 'form_ms' and f.created_at < uc.created_at)
     -- an account staff added in Admin never saw the form (2026-12-21)
     and not exists (select 1 from record_origin ro where ro.kind = 'account' and ro.ref = p_user::text and ro.origin = 'manual') then
    if not (uc.raw_user_meta_data ? 'form_ms') then
      score := score + 30; reasons := reasons || 'Signed up without using the site''s form'::text;
    elsif (uc.raw_user_meta_data ->> 'form_ms') ~ '^\d+$' and (uc.raw_user_meta_data ->> 'form_ms')::bigint < 8000 then
      score := score + 40; reasons := reasons || ('Filled the sign-up form in ' || round((uc.raw_user_meta_data ->> 'form_ms')::numeric / 1000, 1) || ' seconds');
    end if;
  end if;
  if uc.email_confirmed_at is not null and uc.email_confirmed_at - uc.created_at < interval '10 seconds' then
    score := score + 30; reasons := reasons || ('Confirmed the email ' || extract(epoch from uc.email_confirmed_at - uc.created_at)::int || ' seconds after signing up');
  elsif uc.email_confirmed_at is null and uc.created_at < now() - interval '48 hours' then
    score := score + 15; reasons := reasons || 'Never confirmed the email'::text;
  end if;
  if dom <> all(free_mail) then
    select count(*) into n from auth.users u where u.id <> p_user and lower(split_part(u.email, '@', 2)) = dom
       and u.created_at between uc.created_at - interval '1 hour' and uc.created_at + interval '1 hour';
    if n >= 2 then score := score + 20; reasons := reasons || ('One of ' || n + 1 || ' sign-ups from ' || dom || ' within an hour'); end if;
  end if;
  score := least(score, 100);
end $$;
revoke execute on function public.bot_signals(uuid) from public, anon, authenticated;

-- ---- jail and the existing suspension machinery (2026-12-21) ----------------
-- Jail is a suspension, so it passes through guard_suspension() and the two
-- suspension notices. While jail_account() or a release runs, it sets
-- circuits.jail for its own transaction: the guard lets the change through
-- (jailing can be set off by the owner's own save) and the generic
-- "suspended" notices step aside for the "under review" ones below. Nothing
-- a browser can call sets that setting.
create or replace function public.guard_suspension() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
begin
  if new.suspended_at is distinct from old.suspended_at
     and auth.uid() is not null and not is_staff()
     and coalesce(current_setting('circuits.jail', true), '') <> 'on' then
    raise exception 'Only Circuits.com staff can suspend or reinstate'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end $function$;

create or replace function public.notify_companies() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
begin
  if new.talent_access_until is distinct from old.talent_access_until then
    if new.talent_access_until is not null and (old.talent_access_until is null or new.talent_access_until > old.talent_access_until) then
      perform notify_company(new.slug, 'Talent Access is on until ' || to_char(new.talent_access_until, 'FMMonth DD, YYYY'),
        'Search Recruits now shows full names, contact details and resumes for ' || new.name || ' until ' || to_char(new.talent_access_until, 'FMMonth DD, YYYY') || '.');
    elsif new.talent_access_until is null then
      perform notify_company(new.slug, 'Talent Access ended', 'Recruit details are blurred again for ' || new.name || '. Reply through the Contact page to renew.');
    end if;
  end if;
  if (new.suspended_at is null) <> (old.suspended_at is null) and coalesce(current_setting('circuits.jail', true), '') <> 'on' then
    perform notify_company(new.slug,
      case when new.suspended_at is not null then 'Your company page is suspended' else 'Your company page is back' end,
      case when new.suspended_at is not null then 'Circuits.com suspended ' || new.name || '. Your page and listings are hidden until the suspension is lifted. Reply through the Contact page.'
           else new.name || ' is visible again, and so are its listings.' end, '/contact');
  end if;
  return new;
end $function$;

create or replace function public.notify_profiles() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
begin
  if (new.suspended_at is null) <> (old.suspended_at is null) and coalesce(current_setting('circuits.jail', true), '') <> 'on' then
    perform notify_user(new.user_id,
      case when new.suspended_at is not null then 'Your account is suspended' else 'Your account is back' end,
      case when new.suspended_at is not null then 'Circuits.com suspended your account. Your page is hidden until the suspension is lifted. Reply through the Contact page.'
           else 'Your account is active again and your page is visible.' end, '/contact');
  end if;
  if new.talent_listed and not old.talent_listed and new.talent_status = 'Pending' then
    perform notify_user(new.user_id, 'Your Seeking Employment listing is waiting for approval',
      'Thanks for listing yourself. A person at Circuits.com checks every listing, and you get a message here the moment it is approved.', '/portal#seeking');
    perform notify_staff('Recruit waiting for approval: ' || coalesce(nullif(new.display_name, ''), new.handle),
      coalesce(nullif(new.display_name, ''), new.handle) || coalesce(' (' || nullif(new.title, '') || ')', '') || ' asked to be listed under Seeking Employment. Approve or deny it under Admin, Recruiting Applications.');
  end if;
  if new.talent_status is distinct from old.talent_status and is_staff() then
    perform notify_user(new.user_id,
      case new.talent_status when 'Approved' then 'You are listed under Seeking Employment' when 'Denied' then 'Your Seeking Employment listing was not approved' else 'Your Seeking Employment listing is under review again' end,
      case new.talent_status when 'Approved' then 'Companies searching your keywords can now find you. Keep your experience and keywords up to date from the Seeking Employment tab.'
           when 'Denied' then 'Circuits.com did not approve your listing. Reply through the Contact page if you think this is a mistake or want to know why.'
           else 'Circuits.com is looking at your listing again. You get a message here when that is done.' end, '/portal#seeking');
  elsif new.talent_hidden is distinct from old.talent_hidden and is_staff() then
    perform notify_user(new.user_id,
      case when new.talent_hidden then 'Your profile was hidden from Seeking Employment' else 'Your profile is back under Seeking Employment' end,
      case when new.talent_hidden then 'Circuits.com hid your profile from Seeking Employment listings. Your account is otherwise unchanged. Reply through the Contact page if you think this is a mistake.'
           else 'Companies searching Seeking Employment can find you again.' end, '/portal#seeking');
  end if;
  return new;
end $function$;

-- circuits.jail_quiet = 'on' skips both notices (the first pass over every
-- existing account sends staff one summary instead of 34 alerts)
create or replace function public.jail_account(p_user uuid, p_reason text, p_actor text) returns void
language plpgsql security definer set search_path = public as $$
declare slugs text[]; pj boolean; h text; quiet boolean := coalesce(current_setting('circuits.jail_quiet', true), '') = 'on';
begin
  perform set_config('circuits.jail', 'on', true);
  select coalesce(array_agg(co.slug), '{}') into slugs from company_users cu join companies co on co.slug = cu.company_slug
   where cu.user_id = p_user and co.suspended_at is null;
  update companies set suspended_at = now() where slug = any(slugs);
  update profiles set suspended_at = now() where user_id = p_user and suspended_at is null returning true into pj;
  perform set_config('circuits.jail', '', true);
  update account_flags set status = 'jailed', jailed_at = now(), jailed_slugs = slugs, profile_jailed = coalesce(pj, false)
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
end $$;
revoke execute on function public.jail_account(uuid, text, text) from public, anon, authenticated;

create or replace function public.admin_set_jailed(p_user uuid, p_jail boolean, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare f account_flags%rowtype; h text;
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  perform rescore_account(p_user);
  select * into f from account_flags where user_id = p_user;
  if not found then return; end if;
  if p_jail then
    if f.status <> 'jailed' then perform jail_account(p_user, coalesce(p_reason, 'Jailed by staff'), auth_email()); end if;
    return;
  end if;
  if f.status <> 'jailed' then return; end if;
  perform set_config('circuits.jail', 'on', true);
  update companies set suspended_at = null where slug = any(f.jailed_slugs);
  if f.profile_jailed then update profiles set suspended_at = null where user_id = p_user; end if;
  perform set_config('circuits.jail', '', true);
  update account_flags set status = 'released', released_score = greatest(score, coalesce(released_score, 0)),
         jailed_at = null, jailed_slugs = '{}', profile_jailed = false where user_id = p_user;
  select handle into h from profiles where user_id = p_user;
  insert into security_log (actor, action, target, detail)
  values (auth_email(), 'release_account', coalesce(h, p_user::text), jsonb_build_object('reason', p_reason, 'companies', f.jailed_slugs));
  perform notify_user(p_user, 'Your account is approved',
    'Thanks for waiting. Your account passed review and your page is live on Circuits.com again.', coalesce('/' || h, '/portal'));
end $$;
revoke execute on function public.admin_set_jailed(uuid, boolean, text) from public, anon;
grant execute on function public.admin_set_jailed(uuid, boolean, text) to authenticated;

-- recompute one account; jails it when it crosses the line
create or replace function public.rescore_account(p_user uuid) returns text
language plpgsql security definer set search_path = public as $$
declare s record; sc text; f account_flags%rowtype; st text; hold boolean;
begin
  if p_user is null or not exists (select 1 from auth.users where id = p_user) then return null; end if;
  s := bot_signals(p_user);
  sc := sanctions_check(p_user);
  hold := coalesce(sc like 'hold:%', false);
  select * into f from account_flags where user_id = p_user;
  st := case
    when f.status = 'jailed' then 'jailed'
    when (s.score >= 70 or hold) and not (f.status = 'released' and s.score <= coalesce(f.released_score, 0) and not (hold and not f.sanctions_hold)) then 'jail'
    when f.status = 'released' then 'released'
    when s.score >= 40 then 'watch'
    when s.score > 0 or sc is not null then 'flagged'
    else 'clear' end;
  insert into account_flags (user_id, score, reasons, sanctions, sanctions_hold, status, checked_at)
  values (p_user, s.score, s.reasons, sc, hold, case when st = 'jail' then 'flagged' else st end, now())
  on conflict (user_id) do update set score = excluded.score, reasons = excluded.reasons, sanctions = excluded.sanctions,
    sanctions_hold = excluded.sanctions_hold, checked_at = now(),
    status = case when st = 'jail' then account_flags.status else excluded.status end;
  if st = 'jail' then
    perform jail_account(p_user, 'Bot score ' || s.score || ': ' || array_to_string(s.reasons, '; ')
                                 || coalesce('. Sanctions ' || sc, ''), 'bot-score');
    return 'jailed';
  end if;
  return st;
end $$;
revoke execute on function public.rescore_account(uuid) from public, anon, authenticated;

create or replace function public.rescore_all() returns int
language sql security definer set search_path = public as $$
  select count(rescore_account(id))::int from auth.users;
$$;
revoke execute on function public.rescore_all() from public, anon, authenticated;

-- ---- staff ------------------------------------------------------------------
create or replace function public.admin_flagged_accounts()
returns table(user_id uuid, handle text, display_name text, email text, created_at timestamptz, confirmed boolean,
              score int, reasons text[], sanctions text, status text, company_slug text, company_name text,
              published boolean, checked_at timestamptz)
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  return query
    select f.user_id, p.handle, p.display_name, u.email::text, u.created_at, u.email_confirmed_at is not null,
           f.score, f.reasons, f.sanctions, f.status, c.slug, c.name, c.published, f.checked_at
      from account_flags f join auth.users u on u.id = f.user_id
      left join profiles p on p.user_id = f.user_id
      left join lateral (select co.slug, co.name, co.published from company_users cu join companies co on co.slug = cu.company_slug
                          where cu.user_id = f.user_id order by cu.created_at limit 1) c on true
     where f.status <> 'clear'
     order by (f.status = 'jailed') desc, f.sanctions_hold desc, f.score desc, u.created_at desc;
end $$;
revoke execute on function public.admin_flagged_accounts() from public, anon;
grant execute on function public.admin_flagged_accounts() to authenticated;

-- Delete from the Jail tab: only an account that is in jail, so a real one
-- cannot go by a slip. Its own company pages go through delete_company();
-- deleting the auth row cascades to profiles, company_users, notifications.
create or replace function public.admin_delete_account(p_user uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, auth as $$
declare h text; s text;
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from account_flags where user_id = p_user and status = 'jailed') then
    raise exception 'only an account in jail can be deleted here';
  end if;
  if exists (select 1 from auth.users u join staff st on lower(st.email) = lower(u.email) where u.id = p_user) then
    raise exception 'staff accounts cannot be deleted here';
  end if;
  select handle into h from profiles where user_id = p_user;
  for s in select cu.company_slug from company_users cu where cu.user_id = p_user
            and not exists (select 1 from company_users o where o.company_slug = cu.company_slug and o.user_id <> p_user) loop
    perform delete_company(s, p_reason);
  end loop;
  insert into security_log (actor, action, target, detail)
  values (auth_email(), 'delete_account', coalesce(h, p_user::text), jsonb_build_object('reason', p_reason));
  delete from auth.users where id = p_user;
end $$;
revoke execute on function public.admin_delete_account(uuid, text) from public, anon;
grant execute on function public.admin_delete_account(uuid, text) to authenticated;

-- the owner's own view: the portal says "under review" instead of "suspended"
create or replace function public.my_review_status() returns text
language sql stable security definer set search_path = public as $$
  select status from account_flags where user_id = auth.uid() and status = 'jailed';
$$;
revoke execute on function public.my_review_status() from public, anon;
grant execute on function public.my_review_status() to authenticated;

-- seed: domains seen in the 2026-12-21 scan that the public list lacks
insert into email_domains (domain, kind, source) values
  ('dsmspaces.com', 'disposable', 'scan 2026-12-21'), ('kosave.com', 'disposable', 'scan 2026-12-21'),
  ('thereisnomoat.fyi', 'disposable', 'scan 2026-12-21'),
  ('mail.grokbot.com', 'agent', 'scan 2026-12-21'), ('grokbot.com', 'agent', 'scan 2026-12-21'),
  ('agentmail.to', 'agent', 'scan 2026-12-21')
on conflict (domain) do update set kind = excluded.kind;

-- ---- going live (applied after Jacob saw the dry run) -----------------------
-- Rescore on every save that can change the score. A failure here must never
-- stop someone saving their page, so it is caught and logged instead.
create or replace function public.rescore_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare uid uuid; r record;
begin
  begin
    if tg_table_name = 'companies' then
      for r in select cu.user_id from company_users cu where cu.company_slug = new.slug loop
        perform rescore_account(r.user_id);
      end loop;
      return new;
    end if;
    uid := case tg_table_name when 'users' then new.id else new.user_id end;
    perform rescore_account(uid);
  exception when others then
    raise warning 'rescore_account failed for %: %', coalesce(uid::text, tg_table_name), sqlerrm;
  end;
  return new;
end $$;
revoke execute on function public.rescore_trg() from public, anon, authenticated;

drop trigger if exists rescore_profile_ins on public.profiles;
create trigger rescore_profile_ins after insert on public.profiles for each row execute function rescore_trg();
drop trigger if exists rescore_profile_upd on public.profiles;
create trigger rescore_profile_upd after update of display_name, bio on public.profiles for each row execute function rescore_trg();
drop trigger if exists rescore_company_users on public.company_users;
create trigger rescore_company_users after insert on public.company_users for each row execute function rescore_trg();
drop trigger if exists rescore_company on public.companies;
create trigger rescore_company after update of name, description, tagline, website, other_link, email, phone, address on public.companies
  for each row execute function rescore_trg();
drop trigger if exists rescore_confirmed on auth.users;
create trigger rescore_confirmed after update of email_confirmed_at on auth.users for each row execute function rescore_trg();

-- the Jail tab's Rescan all button
create or replace function public.admin_rescan_accounts() returns int
language plpgsql security definer set search_path = public as $$
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  return rescore_all();
end $$;
revoke execute on function public.admin_rescan_accounts() from public, anon;
grant execute on function public.admin_rescan_accounts() to authenticated;

-- nightly: fresh lists, then every account against them (a company that lands
-- on a list later is caught the next morning; "never confirmed" and "empty
-- after 7 days" age in)
select cron.schedule('screening-sync', '41 5 * * *',
  $c$select net.http_post(url := 'https://ghpruernzhjwsgsezdyn.supabase.co/functions/v1/screening-sync',
    body := '{}'::jsonb, headers := '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds := 300000)$c$);
select cron.schedule('rescore-accounts', '13 6 * * *', 'select public.rescore_all()');

-- and the first pass over every existing account, quietly: staff got one
-- summary in place of 34 alerts, and no owner was emailed (Jacob approved
-- jailing all 34, 2026-12-21)
select set_config('circuits.jail_quiet', 'on', true), public.rescore_all();
select public.notify_staff('34 accounts put in jail',
  'The first bot scan put 34 accounts in jail (throwaway emails, the thereisnomoat.fyi batch and test accounts). '
  || 'They are hidden until staff release or delete them. 6 more are on the watch list and 18 have low flags. Review them in the Jail tab.',
  '/portal#admin');

-- tools/build-profiles.js refuses to drop a profile URL from the sitemap
-- without --force. A suspended or jailed page leaving is deliberate, so the
-- build asks which handles are hidden on purpose. Those pages already answer
-- 404 to everyone, so naming them tells a visitor nothing new.
create or replace function public.sitemap_hidden_handles() returns setof text
language sql stable security definer set search_path = public as $$
  select handle from companies where suspended_at is not null and handle is not null;
$$;
grant execute on function public.sitemap_hidden_handles() to anon, authenticated;
