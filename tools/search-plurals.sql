-- Singular and plural search, and the all-words keyword search (2026-11-27).
-- From the 2026-11-23 change list: "Plurals and singular keyword searches
-- should bring up the same results", and keyword searches follow the Global
-- Directory rule (every typed word matches a company name or keyword)
-- instead of an exact keyword match.
--
-- DEPLOY ORDER. Steps 1 and 2 change the stored keys, and the live site's
-- store.js normKw() must compute the same keys, or a search such as
-- "Defense" finds nothing. So steps 1 and 2 go on in the same minute the
-- branch carrying the new normKw() reaches main, never before.
-- History: applied 2026-11-27 as search_plurals_all_words, then rolled back
-- minutes later as search_plurals_hold_until_merge (old norm_kw restored,
-- keys recomputed) because main still had the old normKw(). Step 3,
-- search_listing_ids, stayed: it is unused until the merge and works with
-- either norm_kw.
-- Dry run before applying: of 296 listing and 23 talent keywords only three
-- keys changed (defense -> defen twice, fuse -> fus), no two keywords merged,
-- and no unique index (banner per keyword, locked position, one keyword per
-- person or job) was broken.

-- 1. norm_kw: the old rules, plus
--    - a capitalised acronym plural drops its s: ICs -> ic, LEDs -> led
--    - a singular ending in ie, che or se meets its plural:
--      movie/movies, cache/caches, lens/lenses, bus/buses, process/processes,
--      status/statuses, gas/gases, bias/biases
--    store.js normKw() is the JavaScript twin and must give the same answer;
--    tools/check.js holds both to the same table of words.
create or replace function public.norm_kw(s text)
 returns text
 language sql
 immutable
 set search_path to 'public', 'pg_temp'
as $function$
  select coalesce(acro, case when length(v) > 3 and right(v,1) = 's' and right(v,2) <> 'ss' and right(u,2) = 'se'
                             then left(v, length(v)-1) else v end)
  from (
    select acro, u, case
        when length(u) > 4 and right(u,2) = 'ie' then left(u, length(u)-2) || 'y'
        when length(u) > 3 and right(u,3) = 'che' then left(u, length(u)-1)
        when length(u) > 3 and right(u,2) = 'se' then left(u, length(u)-1)
        else u end as v
    from (
      select acro, case
          when length(t) > 4 and right(t,3) = 'ies' then left(t, length(t)-3) || 'y'
          when length(t) > 3 and (right(t,3) in ('xes','zes') or right(t,4) in ('ches','shes')) then left(t, length(t)-2)
          when length(t) > 3 and right(t,1) = 's' and right(t,2) <> 'ss' then left(t, length(t)-1)
          else t end as u
      from (
        select case when last ~ '^[A-Z0-9]*[A-Z][A-Z0-9]*s$' and length(last) >= 3 then left(t, length(t)-1) end as acro, t
        from (select lower(pg_catalog.regexp_replace(coalesce(s,''), '[^a-zA-Z0-9]', '', 'g')) as t,
                     coalesce((pg_catalog.regexp_match(coalesce(s,''), '([A-Za-z0-9]+)[^A-Za-z0-9]*$'))[1], '') as last) a
      ) b
    ) c
  ) d
$function$;

-- 2. Recompute the stored keys. SET EXPRESSION (Postgres 17) rewrites the
--    generated column in place, so none of the row triggers on applications
--    (notifications, audit, company sync) fire.
alter table public.applications alter column keyword_norm set expression as (norm_kw(keyword));
alter table public.talent_keywords alter column keyword_norm set expression as (norm_kw(keyword));
alter table public.job_keywords alter column keyword_norm set expression as (norm_kw(keyword));

-- the search log groups by q_norm, so old rows follow the new rule too
update public.searches set q_norm = left(norm_kw(q), 120) where q_norm is distinct from left(norm_kw(q), 120);

-- 3. The all-words search behind the main search bar. Every word typed must
--    start a word of the listing's company name or keyword, singular and
--    plural alike, the Global Directory rule. Returns ids only, so the
--    browser still reads the rows through anon's column grants (store.js
--    APP_PUBLIC_COLS). exact = the listing is under the searched keyword
--    itself; those come first on the page. Security invoker: row-level
--    security decides, as for any other read.
create or replace function public.search_listing_ids(p_q text)
 returns table(id uuid, exact boolean)
 language sql
 stable
 security invoker
 set search_path to 'public', 'pg_temp'
as $function$
  with q as (
    select array_agg(distinct norm_kw(w)) filter (where norm_kw(w) <> '') as ws
    from regexp_split_to_table(left(coalesce(p_q, ''), 200), '[^A-Za-z0-9]+') w
  )
  select a.id, a.keyword_norm = norm_kw(p_q)
  from public.applications a, q
  where a.status = 'Approved' and not a.paused and not a.is_club
    and coalesce(array_length(q.ws, 1), 0) between 1 and 8
    and not exists (
      select 1 from unnest(q.ws) w
      where not exists (
        select 1 from regexp_split_to_table(coalesce(a.company, '') || ' ' || coalesce(a.keyword, ''), '[^A-Za-z0-9]+') h
        where h <> '' and norm_kw(h) like w || '%'))
  limit 500
$function$;
revoke all on function public.search_listing_ids(text) from public;
grant execute on function public.search_listing_ids(text) to anon, authenticated;

-- ---- 2026-12-01: keywords only, and spaces do not matter (Mike's list) ----
-- 1. A keyword search looks at the keyword alone. A company whose NAME holds
--    the words no longer matches (Circuit Design SRL showed ten times under
--    "circuit design"). Typing a company's exact name still opens its page;
--    that is companyPageFor in store.js, not this function.
-- 2. Spaces do not change the answer: "circuitboards" finds "Circuit Boards"
--    and "flexpcb" finds "Rigid Flex PCB". The query with its spaces taken out
--    may start at any word of the keyword and run across the following words;
--    each typed word may do the same. The old word-by-word match still holds.
--    app.js matchesQuery() is the JavaScript twin used by /global and /clubs.
create or replace function public.search_listing_ids(p_q text)
 returns table(id uuid, exact boolean)
 language sql
 stable
 security invoker
 set search_path to 'public', 'pg_temp'
as $function$
  with q as (
    select norm_kw(left(coalesce(p_q, ''), 200)) as whole,
           array_agg(distinct norm_kw(w)) filter (where norm_kw(w) <> '') as ws
    from regexp_split_to_table(left(coalesce(p_q, ''), 200), '[^A-Za-z0-9]+') w
  ), k as (
    select a.id, a.keyword_norm,
           array(select h from regexp_split_to_table(coalesce(a.keyword, ''), '[^A-Za-z0-9]+') h where h <> '') as hs
    from public.applications a
    where a.status = 'Approved' and not a.paused and not a.is_club
  )
  select k.id, k.keyword_norm = q.whole
  from k, q
  where coalesce(array_length(q.ws, 1), 0) between 1 and 8
    and (
      exists (select 1 from generate_subscripts(k.hs, 1) i
              where norm_kw(array_to_string(k.hs[i:], '')) like q.whole || '%')
      or not exists (
        select 1 from unnest(q.ws) w
        where not exists (
          select 1 from generate_subscripts(k.hs, 1) i
          where norm_kw(k.hs[i]) like w || '%'
             or norm_kw(array_to_string(k.hs[i:], '')) like w || '%')))
  limit 500
$function$;
revoke all on function public.search_listing_ids(text) from public;
grant execute on function public.search_listing_ids(text) to anon, authenticated;

-- ---- 2026-12-01: synonyms ----------------------------------------------------
-- "printed circuit board" finds "PCB", "surface mount" finds "SMT", and so on.
-- One list, search_synonyms: phrases with the same group_id mean the same
-- thing. A query that contains one of them is also searched with each of the
-- others in its place (one swap per variant, up to 12 variants), and a listing
-- matches if any variant matches by the rules above. Plurals and spaces still
-- do not matter: phrases are compared word by word through norm_kw.
-- The site reads the same table (store.js fetchSynonyms, app.js
-- searchVariants) for /global and /clubs, so the list lives in one place.
-- To add a group: insert rows with a new group_id; no code changes.
create table if not exists public.search_synonyms (
  group_id int not null,
  phrase text not null,
  primary key (group_id, phrase)
);
alter table public.search_synonyms enable row level security;
drop policy if exists search_synonyms_read on public.search_synonyms;
create policy search_synonyms_read on public.search_synonyms for select to anon, authenticated using (true);
revoke all on public.search_synonyms from anon, authenticated;
grant select on public.search_synonyms to anon, authenticated;

insert into public.search_synonyms (group_id, phrase) values
  (1, 'pcb'), (1, 'printed circuit board'), (1, 'circuit board'), (1, 'pwb'), (1, 'printed wiring board'),
  (2, 'pcba'), (2, 'pcb assembly'), (2, 'printed circuit board assembly'), (2, 'circuit board assembly'),
  (3, 'smt'), (3, 'surface mount'), (3, 'surface mount technology'),
  (4, 'tht'), (4, 'through hole'), (4, 'through hole technology'),
  (5, 'ic'), (5, 'integrated circuit'),
  (6, 'fpc'), (6, 'flex pcb'), (6, 'flexible pcb'), (6, 'flex circuit'), (6, 'flexible printed circuit'),
  (7, 'mcu'), (7, 'microcontroller'),
  (8, 'fpga'), (8, 'field programmable gate array'),
  (9, 'emi'), (9, 'electromagnetic interference'),
  (10, 'emc'), (10, 'electromagnetic compatibility'),
  (11, 'psu'), (11, 'power supply'),
  (12, 'led'), (12, 'light emitting diode'),
  (13, 'ems'), (13, 'electronic manufacturing service'), (13, 'contract manufacturing'),
  (14, 'bom'), (14, 'bill of material'),
  (15, 'rf'), (15, 'radio frequency'),
  (16, 'dfm'), (16, 'design for manufacturing'),
  (17, 'esd'), (17, 'electrostatic discharge'),
  (18, 'wire harness'), (18, 'cable harness'), (18, 'wiring harness'),
  (19, 'pmic'), (19, 'power management ic'),
  (20, 'adc'), (20, 'analog to digital converter'),
  (21, 'dac'), (21, 'digital to analog converter'),
  (22, 'iot'), (22, 'internet of things'),
  (23, 'ai'), (23, 'artificial intelligence'),
  (24, 'odm'), (24, 'original design manufacturer'),
  (25, 'oem'), (25, 'original equipment manufacturer')
on conflict do nothing;

-- Speed (2026-12-01): normalizing every keyword word by word on each search
-- took seconds (4.5 s for "pcb"). Each listing's words are normalized once,
-- when it is saved, into two stored columns: keyword_heads (each word) and
-- keyword_tails (the words from each position on, run together, for "spaces
-- do not matter"). The synonym phrases get the same treatment (words). A
-- search now only compares short strings: about 40 to 80 ms.
create or replace function public.kw_heads(s text) returns text[]
 language sql immutable set search_path to 'public', 'pg_temp'
as $$ select coalesce(array_agg(norm_kw(h) order by o), '{}') from regexp_split_to_table(coalesce(s, ''), '[^A-Za-z0-9]+') with ordinality t(h, o) where h <> '' $$;
create or replace function public.kw_tails(s text) returns text[]
 language sql immutable set search_path to 'public', 'pg_temp'
as $$ select coalesce(array_agg(norm_kw(array_to_string(x.w[i:], '')) order by i), '{}')
      from (select array(select h from regexp_split_to_table(coalesce(s, ''), '[^A-Za-z0-9]+') with ordinality t(h, o) where h <> '' order by o) w) x,
           generate_subscripts(x.w, 1) i $$;
alter table public.applications add column if not exists keyword_heads text[] generated always as (public.kw_heads(keyword)) stored;
alter table public.applications add column if not exists keyword_tails text[] generated always as (public.kw_tails(keyword)) stored;
grant select (keyword_heads, keyword_tails) on public.applications to anon, authenticated;
alter table public.search_synonyms add column if not exists words text[] generated always as (public.kw_heads(phrase)) stored;
grant select (words) on public.search_synonyms to anon, authenticated;

-- the query, and each one-swap variant of it, as normalized words
create or replace function public.search_variants(p_q text)
 returns setof text
 language plpgsql
 stable
 security invoker
 set search_path to 'public', 'pg_temp'
as $function$
declare words text[]; outs text[]; g record; ph text[]; n int; i int; j int; k int;
begin
  words := kw_heads(left(coalesce(p_q, ''), 200));
  outs := array[array_to_string(words, ' ')];
  if coalesce(array_length(words, 1), 0) = 0 then return query select x from unnest(outs) x where x <> ''; return; end if;
  for g in select s.group_id, array_agg(array_to_string(s.words, ' ')) phrases from search_synonyms s group by s.group_id loop
    for k in 1 .. array_length(g.phrases, 1) loop
      ph := string_to_array(g.phrases[k], ' ');
      n := coalesce(array_length(ph, 1), 0);
      if n = 0 or n > array_length(words, 1) then continue; end if;
      for i in 1 .. array_length(words, 1) - n + 1 loop
        if words[i:i + n - 1] = ph then
          for j in 1 .. array_length(g.phrases, 1) loop
            if j = k then continue; end if;
            outs := outs || array_to_string(words[1:i - 1] || string_to_array(g.phrases[j], ' ') || words[i + n:array_length(words, 1)], ' ');
          end loop;
        end if;
      end loop;
    end loop;
  end loop;
  return query select distinct x from unnest(outs[1:12]) x where x <> '';
end $function$;
grant execute on function public.search_variants(text) to anon, authenticated;

-- the search, run once per variant over the stored words; a listing
-- matches if any variant does
create or replace function public.search_listing_ids(p_q text)
 returns table(id uuid, exact boolean)
 language sql
 stable
 security invoker
 set search_path to 'public', 'pg_temp'
as $function$
  with qv as materialized (
    select replace(v.x, ' ', '') as whole, string_to_array(v.x, ' ') as ws
    from search_variants(p_q) v(x)
  ), hit as (
    select a.id, a.keyword_norm = qv.whole as exact
    from public.applications a, qv
    where a.status = 'Approved' and not a.paused and not a.is_club
      and coalesce(array_length(qv.ws, 1), 0) between 1 and 8
      and (exists (select 1 from unnest(a.keyword_tails) t where t like qv.whole || '%')
        or not exists (select 1 from unnest(qv.ws) w
                       where not exists (select 1 from unnest(a.keyword_heads || a.keyword_tails) x where x like w || '%')))
  )
  select hit.id, bool_or(hit.exact) from hit group by hit.id limit 500
$function$;
revoke all on function public.search_listing_ids(text) from public;
grant execute on function public.search_listing_ids(text) to anon, authenticated;

-- ---- 2026-12-11: exact word by word; the sitemap's keyword pages -----------
-- 1. exact compared the query's variants, singular word by word, with
--    keyword_norm, which norm_kw singularises only at the very end. So
--    "4G GPS" (norm 4ggp) and "Electronic Components Distributor" were never
--    exact even under their own spelling: 15 live keywords drew their own
--    page as word matches only, and the page told Google noindex while the
--    sitemap listed it (Search Console, 2026-12-03). keyword_heads is the
--    same word-by-word rule the query goes through, so it is compared now.
--    Checked: all 323 live keywords are exact under their own spelling (308
--    before), none lost.
create or replace function public.search_listing_ids(p_q text)
 returns table(id uuid, exact boolean)
 language sql
 stable
 security invoker
 set search_path to 'public', 'pg_temp'
as $function$
  with qv as materialized (
    select replace(v.x, ' ', '') as whole, string_to_array(v.x, ' ') as ws
    from search_variants(p_q) v(x)
  ), hit as (
    select a.id, array_to_string(a.keyword_heads, '') = qv.whole as exact
    from public.applications a, qv
    where a.status = 'Approved' and not a.paused and not a.is_club
      and coalesce(array_length(qv.ws, 1), 0) between 1 and 8
      and (exists (select 1 from unnest(a.keyword_tails) t where t like qv.whole || '%')
        or not exists (select 1 from unnest(qv.ws) w
                       where not exists (select 1 from unnest(a.keyword_heads || a.keyword_tails) x where x like w || '%')))
  )
  select hit.id, bool_or(hit.exact) from hit group by hit.id limit 500
$function$;
revoke all on function public.search_listing_ids(text) from public;
grant execute on function public.search_listing_ids(text) to anon, authenticated;

-- 2. The keyword result pages worth a sitemap entry, spelled as the page's own
--    canonical (app.js canonicalKeyword): every live keyword is searched
--    exactly as /results?q= would search it, and only the canonical spelling
--    of a page with exact listings is kept. Synonyms are one page: "pcb
--    design" is listed as its canonical "circuit board design". Read by
--    tools/build-profiles.js. Security invoker, so anon sees what the site sees.
create or replace function public.sitemap_keywords()
 returns setof text
 language sql
 stable
 security invoker
 set search_path to 'public', 'pg_temp'
as $function$
  with k as (
    select distinct lower(regexp_replace(trim(keyword), '\s+', ' ', 'g')) q
    from public.applications
    where status = 'Approved' and not paused and not is_club and keyword is not null
      and keyword_norm is not null and keyword_norm <> 'sample' and company_slug not like 'sample-%'
  ), canon as (
    select k.q, min(lower(regexp_replace(trim(a.keyword), '\s+', ' ', 'g'))) c
    from k cross join lateral public.search_listing_ids(k.q) h
    join public.applications a on a.id = h.id
    join public.companies co on co.slug = a.company_slug and co.published and co.suspended_at is null
    where h.exact and a.company_slug not like 'sample-%'
    group by k.q
  )
  select distinct c from canon where c is not null order by 1
$function$;
revoke all on function public.sitemap_keywords() from public;
grant execute on function public.sitemap_keywords() to anon, authenticated;

-- 2026-12-11, later: the nightly sitemap build timed out. sitemap_keywords()
-- takes about 3 seconds (a search per keyword) and anon's statement_timeout
-- is 3s. The work now runs hourly as refresh_sitemap_keywords() (pg_cron,
-- minute 41) into sitemap_keyword_cache; sitemap_keywords() only reads that
-- table, so the bot's call returns in about a millisecond.
alter function public.sitemap_keywords() rename to sitemap_keywords_live;
revoke execute on function public.sitemap_keywords_live() from public, anon, authenticated;

create table if not exists public.sitemap_keyword_cache (
  q text primary key,
  refreshed_at timestamptz not null default now()
);
alter table public.sitemap_keyword_cache enable row level security;
drop policy if exists sitemap_keyword_cache_read on public.sitemap_keyword_cache;
create policy sitemap_keyword_cache_read on public.sitemap_keyword_cache for select to anon, authenticated using (true);
revoke all on public.sitemap_keyword_cache from anon, authenticated;
grant select on public.sitemap_keyword_cache to anon, authenticated;

create or replace function public.refresh_sitemap_keywords()
returns int language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  create temp table _sk on commit drop as select distinct k as q from public.sitemap_keywords_live() k where k is not null;
  delete from public.sitemap_keyword_cache c where not exists (select 1 from _sk where _sk.q = c.q);
  insert into public.sitemap_keyword_cache (q, refreshed_at) select q, now() from _sk
    on conflict (q) do update set refreshed_at = excluded.refreshed_at;
  select count(*) into n from public.sitemap_keyword_cache;
  return n;
end $$;
revoke execute on function public.refresh_sitemap_keywords() from public, anon, authenticated;

create or replace function public.sitemap_keywords()
returns setof text language sql stable set search_path = public, pg_temp as $$
  select q from public.sitemap_keyword_cache order by 1
$$;
grant execute on function public.sitemap_keywords() to anon, authenticated;

select public.refresh_sitemap_keywords();
select cron.schedule('refresh-sitemap-keywords', '41 * * * *', 'select public.refresh_sitemap_keywords()');
