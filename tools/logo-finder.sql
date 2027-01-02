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
