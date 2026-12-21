-- Keywords and parts for pages with no account (Jacob, 2026-12-21). Applied
-- to circuits-com as page_listings.
--
-- admin_add_keywords and admin_add_parts took an account and found its page.
-- The 30 imported New York pages have no account, so staff could not add to
-- them from Manage Accounts. Both now take p_slug as well: with no p_user the
-- page is looked up by its slug, and nobody is notified (there is no inbox).

drop function if exists public.admin_add_keywords(uuid, text[]);
create or replace function public.admin_add_keywords(p_user uuid, p_keywords text[], p_slug text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare s text; c companies%rowtype; k text; kn text; added text[] := '{}'; skipped text[] := '{}'; pid uuid; lst text;
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  s := case when p_user is null then (select slug from companies where slug = p_slug) else admin_ensure_page(p_user) end;
  if s is null then raise exception 'no such page' using errcode = 'no_data_found'; end if;
  select * into c from companies where slug = s;
  perform set_config('circuits.admin_kw', 'on', true);
  for k in select distinct on (norm_kw(trim(x))) trim(x) from unnest(coalesce(p_keywords, '{}')) x
            where length(trim(x)) between 2 and 60 limit 10 loop
    kn := norm_kw(k);
    if exists (select 1 from applications a where a.company_slug = s and a.keyword_norm = kn and not a.is_part and a.status = 'Approved') then
      skipped := skipped || k; continue;
    end if;
    pid := null;
    select a.id into pid from applications a where a.company_slug = s and a.keyword_norm = kn and not a.is_part and a.status = 'Pending' limit 1;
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
end $function$;
revoke execute on function public.admin_add_keywords(uuid, text[], text) from public, anon;
grant execute on function public.admin_add_keywords(uuid, text[], text) to authenticated;

drop function if exists public.admin_add_parts(uuid, text[]);
create or replace function public.admin_add_parts(p_user uuid, p_parts text[], p_slug text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare s text; c companies%rowtype; k text; pk text; added text[] := '{}'; skipped text[] := '{}'; pid uuid; lst text;
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  s := case when p_user is null then (select slug from companies where slug = p_slug) else admin_ensure_page(p_user) end;
  if s is null then raise exception 'no such page' using errcode = 'no_data_found'; end if;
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
end $function$;
revoke execute on function public.admin_add_parts(uuid, text[], text) from public, anon;
grant execute on function public.admin_add_parts(uuid, text[], text) to authenticated;

-- Add account with no email (2026-12-21): staff make a page with nobody's
-- account behind it, so the company can claim it later with its claim link.
create or replace function public.admin_create_page(p_name text, p_handle text)
returns text language plpgsql security definer set search_path to 'public' as $function$
declare h text := lower(trim(coalesce(p_handle, ''))); n text := trim(coalesce(p_name, ''));
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  if length(n) < 2 then raise exception 'Give the page a name.' using errcode = 'check_violation'; end if;
  if h !~ '^[a-z0-9_-]{3,32}$' then raise exception 'Use 3 to 32 letters, numbers, dashes or underscores for the address.' using errcode = 'check_violation'; end if;
  if exists (select 1 from companies where slug = h or lower(handle) = h) or exists (select 1 from profiles where lower(handle) = h) then
    raise exception 'circuits.com/% is taken.', h using errcode = 'unique_violation';
  end if;
  insert into companies (slug, name, handle, published) values (h, n, h, true);
  insert into record_origin (kind, ref, origin, note, set_by, set_at) values ('company', h, 'manual', 'Added in Admin, no account', auth_email(), now())
  on conflict do nothing;
  insert into security_log (actor, action, target, detail) values (auth_email(), 'admin_create_page', h, jsonb_build_object('name', n));
  return h;
end $function$;
revoke execute on function public.admin_create_page(text, text) from public, anon;
grant execute on function public.admin_create_page(text, text) to authenticated;

-- /suppliers (2026-12-21): the A to Z list of every company is a root page,
-- so no company may take the address.
insert into public.reserved_handles (name) values ('suppliers') on conflict do nothing;
