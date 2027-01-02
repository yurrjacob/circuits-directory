-- Logo finder (Jacob, 2027-01-02): what the logo-finder edge function
-- (tools/edge-logos.ts) found on each company's own website. Dry run:
-- nothing here touches a profile. Applied as migration logo_candidates.
create table if not exists public.logo_candidates (
  slug text primary key, website text, status text not null, method text, url text,
  mime text, bytes int, width int, height int, note text, checked_at timestamptz not null default now());
alter table public.logo_candidates enable row level security;
drop policy if exists logo_candidates_staff on public.logo_candidates;
create policy logo_candidates_staff on public.logo_candidates for select using (is_staff());

-- the companies to look at: live, with a website, and no logo yet
create or replace function public.logos_to_find(p_offset int, p_limit int)
 returns table(slug text, website text) language sql stable security definer set search_path to 'public'
as $$
  select c.slug, c.website from companies c
   where c.kind <> 'club' and c.suspended_at is null and coalesce(c.logo, '') = '' and coalesce(c.website, '') <> ''
   order by c.slug offset greatest(p_offset, 0) limit least(greatest(p_limit, 1), 50);
$$;
create or replace function public.save_logo_candidates(p_rows jsonb)
 returns int language plpgsql security definer set search_path to 'public'
as $$
declare n int;
begin
  insert into logo_candidates (slug, website, status, method, url, mime, bytes, width, height, note, checked_at)
  select r->>'slug', r->>'website', r->>'status', r->>'method', r->>'url', r->>'mime',
         (r->>'bytes')::int, (r->>'width')::int, (r->>'height')::int, left(r->>'note', 300), now()
    from jsonb_array_elements(p_rows) r
  on conflict (slug) do update set website = excluded.website, status = excluded.status, method = excluded.method,
    url = excluded.url, mime = excluded.mime, bytes = excluded.bytes, width = excluded.width, height = excluded.height,
    note = excluded.note, checked_at = now();
  get diagnostics n = row_count; return n;
end $$;
revoke execute on function public.logos_to_find(int, int), public.save_logo_candidates(jsonb) from public, anon, authenticated;

-- 2027-01-02, applied by hand after review: 72 logos the finder found, each
-- looked at, trimmed and centered in a 256px square under assets/logos/
-- (white logos on a dark tile). Only fills a logo that is still empty.
with s(slug) as (select unnest(string_to_array('360-test-labs,aa-technology-inc,able-electronics-inc,advanced-component-testing,all-shore-industries,ambit-electronics-inc,amd,applied-power-systems,aq-wiring-systems-ny,avantek-llc,becker-electronics-inc,behlman-electronics,bevy-electronics,c-and-d-assembly-inc,carlin-systems-inc,cem-ltd,central-semiconductor-llc,challenge-electronics,dan-mar-components-inc,dayton-t-brown-inc,della-systems-inc,derf-electronics-corp,eagle-metalcraft,edge-electronics,elexana,emcom-inc,ems-technologies,encore-electronics-inc,espey-mfg-and-electronics-corp,excel-components-and-supply-inc,express-technology-group-inc,frequency-electronics,genelco-industries,globalfoundries,globe-electronic-hardware-inc,impulse-technologies,indium-corporation,invelox-micro,isl-products-international,linrose-electronics,m-tron-components,magnificai,mg-electronics,microart-services,mini-circuits,mitchell-electronics-corporation,mpl-incorporated,narda-miteq,northeast-metrology-corp,northeastern-electronics,onsemi,pico-electronics,polyfusion-electronics-inc,pride-electronics,promptus-electronic-hardware,ptm-electronics,ravin-electronics-llc,resonance-technologies-inc,retlif-testing-laboratories,rlc-electronics,semitronics-corporation,shogyo-international,spectrum-component-supply-corp,stack-electronics,standard-printed-circuits-epec,surge-components,tcs-electronics-by-fathom,tekmar-sales,tokyo-electron-america,touchstone-technology-inc,trans-pacific-technologies,wolfspeed', ',')))
update companies c set logo = 'https://circuits.com/assets/logos/' || c.slug || '.png'
  from s where c.slug = s.slug and coalesce(c.logo, '') = '';
with s(slug) as (select unnest(string_to_array('360-test-labs,aa-technology-inc,able-electronics-inc,advanced-component-testing,all-shore-industries,ambit-electronics-inc,amd,applied-power-systems,aq-wiring-systems-ny,avantek-llc,becker-electronics-inc,behlman-electronics,bevy-electronics,c-and-d-assembly-inc,carlin-systems-inc,cem-ltd,central-semiconductor-llc,challenge-electronics,dan-mar-components-inc,dayton-t-brown-inc,della-systems-inc,derf-electronics-corp,eagle-metalcraft,edge-electronics,elexana,emcom-inc,ems-technologies,encore-electronics-inc,espey-mfg-and-electronics-corp,excel-components-and-supply-inc,express-technology-group-inc,frequency-electronics,genelco-industries,globalfoundries,globe-electronic-hardware-inc,impulse-technologies,indium-corporation,invelox-micro,isl-products-international,linrose-electronics,m-tron-components,magnificai,mg-electronics,microart-services,mini-circuits,mitchell-electronics-corporation,mpl-incorporated,narda-miteq,northeast-metrology-corp,northeastern-electronics,onsemi,pico-electronics,polyfusion-electronics-inc,pride-electronics,promptus-electronic-hardware,ptm-electronics,ravin-electronics-llc,resonance-technologies-inc,retlif-testing-laboratories,rlc-electronics,semitronics-corporation,shogyo-international,spectrum-component-supply-corp,stack-electronics,standard-printed-circuits-epec,surge-components,tcs-electronics-by-fathom,tekmar-sales,tokyo-electron-america,touchstone-technology-inc,trans-pacific-technologies,wolfspeed', ',')))
update applications a set logo = 'https://circuits.com/assets/logos/' || a.company_slug || '.png'
  from s where a.company_slug = s.slug and coalesce(a.logo, '') = '';
-- added for the staff review of found files
alter table public.logo_candidates add column if not exists b64 text;

-- 2027-01-02, applied as migration logo_review: the finder runs nightly and
-- staff check what it finds in Admin, Accounts, Logos to check (admin.js
-- openLogoReview). New companies are looked at the next night; a company
-- already looked at waits 20 days; rejected or applied ones never again.
create or replace function public.logos_to_find(p_offset int, p_limit int)
 returns table(slug text, website text) language sql stable security definer set search_path to 'public'
as $$
  select c.slug, c.website from companies c
   left join logo_candidates l on l.slug = c.slug
   where c.kind <> 'club' and c.suspended_at is null and coalesce(c.logo, '') = '' and coalesce(c.website, '') <> ''
     and (l.slug is null or (l.status not in ('rejected', 'applied') and l.b64 is null and l.checked_at < now() - interval '20 days'))
   order by c.slug offset greatest(p_offset, 0) limit least(greatest(p_limit, 1), 50);
$$;
create or replace function public.save_logo_candidates(p_rows jsonb)
 returns int language plpgsql security definer set search_path to 'public'
as $$
declare n int; k int;
begin
  insert into logo_candidates (slug, website, status, method, url, mime, bytes, width, height, note, b64, checked_at)
  select r->>'slug', r->>'website', r->>'status', r->>'method', r->>'url', r->>'mime',
         (r->>'bytes')::int, (r->>'width')::int, (r->>'height')::int, left(r->>'note', 300), r->>'b64', now()
    from jsonb_array_elements(p_rows) r
  on conflict (slug) do update set website = excluded.website, status = excluded.status, method = excluded.method,
    url = excluded.url, mime = excluded.mime, bytes = excluded.bytes, width = excluded.width, height = excluded.height,
    note = excluded.note, b64 = excluded.b64, checked_at = now();
  get diagnostics n = row_count;
  select count(*) into k from jsonb_array_elements(p_rows) r where r->>'b64' is not null;
  if k > 0 then
    perform notify_staff('Logos to check: ' || k || ' found',
      k || ' company logo' || case when k = 1 then ' was' else 's were' end || ' found on company websites. Check each one in Admin, Accounts, Logos to check, before it goes live.',
      '/portal#admin:companies');
  end if;
  return n;
end $$;
revoke execute on function public.logos_to_find(int, int), public.save_logo_candidates(jsonb) from public, anon, authenticated;
create or replace function public.logo_review_list()
 returns table(slug text, name text, website text, method text, mime text, b64 text, checked_at timestamptz)
 language sql stable security definer set search_path to 'public'
as $$
  select l.slug, c.name, c.website, l.method, l.mime, l.b64, l.checked_at
    from logo_candidates l join companies c on c.slug = l.slug
   where is_staff() and l.b64 is not null and l.status in ('good', 'check')
     and coalesce(c.logo, '') = '' and c.suspended_at is null
   order by l.checked_at desc, l.slug;
$$;
create or replace function public.logo_review_decide(p_slug text, p_url text)
 returns text language plpgsql security definer set search_path to 'public'
as $$
begin
  if not is_staff() then raise exception 'staff only'; end if;
  if p_url is null then
    update logo_candidates set status = 'rejected', b64 = null where slug = p_slug;
    return 'rejected';
  end if;
  if p_url !~ '^https://[a-z0-9]+\.supabase\.co/storage/v1/object/public/logos/' then raise exception 'not a Circuits.com logo file'; end if;
  update companies set logo = p_url where slug = p_slug and coalesce(logo, '') = '';
  update applications set logo = p_url where company_slug = p_slug and coalesce(logo, '') = '';
  update profiles p set photo_url = p_url from company_users cu
   where cu.company_slug = p_slug and p.user_id = cu.user_id and coalesce(p.photo_url, '') = '';
  update logo_candidates set status = 'applied', b64 = null, url = p_url where slug = p_slug;
  return 'applied';
end $$;
revoke execute on function public.logo_review_list(), public.logo_review_decide(text, text) from public, anon;
grant execute on function public.logo_review_list(), public.logo_review_decide(text, text) to authenticated;
update logo_candidates l set status = 'applied', b64 = null from companies c
 where c.slug = l.slug and c.logo like 'https://circuits.com/assets/logos/%';
update logo_candidates set status = 'rejected', b64 = null
 where slug in ('delojama-technologies','ibm-research','mast-distributors','schlegel-electronic-materials','yankee-tronics','gem-cap-components','ansen','ansen-corporation','sherburn-electronics');
select cron.schedule('logo-finder', '23 6 * * *', $$
  select net.http_post(url := 'https://ghpruernzhjwsgsezdyn.supabase.co/functions/v1/logo-finder',
    body := jsonb_build_object('offset', o, 'limit', 50), headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 300000) from generate_series(0, 100, 50) o
$$);
