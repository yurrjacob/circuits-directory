-- Search word boundaries (Jacob, 2026-12-21). Applied to circuits-com as search_boundary.
-- A query typed without spaces ("pcbassembly") is matched against a keyword's
-- words glued together, so "pcba" (the synonym for pcb assembly) also matched
-- "pcb autorouter": pcb + the "a" of autorouter. Now a run of glued words may
-- end inside the next word only if at least 3 of its letters are typed, so
-- "pcbassem" still finds pcb assembly but "pcba" no longer finds pcb autorouter.
-- Inside a single word any prefix still matches ("auto" finds autorouter).
create or replace function public.kw_prefix_match(p_heads text[], p_q text)
returns boolean language sql immutable set search_path to 'public', 'pg_temp' as $$
  select coalesce(p_q, '') <> '' and exists (
    select 1
      from generate_series(1, coalesce(array_length(p_heads, 1), 0)) i,
           generate_series(i, array_length(p_heads, 1)) j,
           lateral (select array_to_string(p_heads[i:j - 1], '') as pre) a,
           lateral (select substr(p_q, length(a.pre) + 1) as rest) b
     where left(p_q, length(a.pre)) = a.pre
       and b.rest <> ''
       and p_heads[j] like b.rest || '%'
       and (j = i or length(b.rest) >= 3 or b.rest = p_heads[j]))
$$;

create or replace function public.search_listing_ids(p_q text)
returns table(id uuid, exact boolean) language sql stable set search_path to 'public', 'pg_temp' as $$
  with qv as materialized (
    select replace(v.x, ' ', '') as whole, string_to_array(v.x, ' ') as ws
    from search_variants(p_q) v(x)
  ), hit as (
    select a.id, array_to_string(a.keyword_heads, '') = qv.whole as exact
    from public.applications a, qv
    where a.status = 'Approved' and not a.paused and not a.is_club and not a.is_part
      and coalesce(array_length(qv.ws, 1), 0) between 1 and 8
      and (kw_prefix_match(a.keyword_heads, qv.whole)
        or not exists (select 1 from unnest(qv.ws) w where not kw_prefix_match(a.keyword_heads, w)))
  )
  select hit.id, bool_or(hit.exact) from hit group by hit.id limit 500
$$;

-- "PC Board Assembly" used to be found by "pcb" only through the glued "pcboard..."
-- (pcb = pc + one letter of board). Say it in the synonym list instead.
insert into public.search_synonyms (group_id, phrase) values (1, 'pc board'), (2, 'pc board assembly')
on conflict do nothing;
