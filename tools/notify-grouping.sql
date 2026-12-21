-- Grouped listing notices (Jacob, 2026-12-21). Applied to circuits-com as notify_grouping.
--
-- One sign-up with 10 keywords used to leave 10 "Listing request received"
-- notices, then 10 "listing is live" ones. Now a batch is one notice: the
-- first creates it, the rest of the batch (within 30 minutes, while it is
-- unread) add their keyword to its list and it moves back to the top.
-- Subjects still match edge-notify's "covered by the dedicated mail" test,
-- so these never send a second email.

alter table public.notifications add column if not exists group_key text;
alter table public.notifications add column if not exists items text[];
create index if not exists notifications_group_idx on public.notifications (user_id, group_key) where group_key is not null;

create or replace function public.notify_listing_group(p_user uuid, p_kind text, p_key text, p_company text, p_kw text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare n notifications%rowtype; its text[]; cnt int; subj text; txt text; lnk text; list text; co text;
begin
  if p_user is null then return; end if;
  co := coalesce(nullif(rtrim(trim(coalesce(p_company, '')), '.'), ''), 'your company');
  select * into n from notifications
   where user_id = p_user and group_key = p_kind || ':' || p_key and read_at is null and created_at > now() - interval '30 minutes'
   order by created_at desc limit 1;
  its := (select array_agg(distinct x order by x) from unnest(coalesce(n.items, '{}') || p_kw) x);
  cnt := cardinality(its);
  list := (select string_agg('• ' || x, E'\n') from unnest(its) x);
  if p_kind = 'request' then
    subj := 'Listing request received: ' || case when cnt = 1 then '"' || its[1] || '"' else cnt || ' keywords' end;
    txt := 'We received ' || case when cnt = 1 then 'your listing request' else cnt || ' listing requests' end || ' for ' || co || E':\n'
         || list || E'\n\nA person reviews every listing. You will get a message here as soon as ' || case when cnt = 1 then 'it is' else 'they are' end || ' approved.';
    lnk := '/portal#listings';
  elsif p_kind = 'live' then
    subj := case when cnt = 1 then 'Your "' || its[1] || '" listing is live' else 'Your Directory listing is live' end;
    txt := co || E' now shows up when buyers search:\n' || list
         || E'\n\nNext: add certifications, team and photos from the Listings tab, and switch on buyer reviews if you want them.';
    lnk := case when cnt = 1 then '/results?q=' || its[1] else '/portal#listings' end;
  else
    subj := case when cnt = 1 then 'Your "' || its[1] || '" listing was not approved' else 'Your Directory listing was not approved' end;
    txt := 'Circuits.com did not approve ' || case when cnt = 1 then 'this keyword' else 'these keywords' end || ' for ' || co || E':\n' || list
         || E'\n\nReply through the Contact page if you think this is a mistake or want to know why.';
    lnk := '/contact';
  end if;
  if n.id is null then
    insert into notifications (user_id, sender_name, sender_avatar, subject, body, link, group_key, items)
    values (p_user, 'Circuits.com', 'https://circuits.com/assets/favicon.png', subj, txt, lnk, p_kind || ':' || p_key, its);
  else
    update notifications set subject = subj, body = txt, link = lnk, items = its, created_at = now() where id = n.id;
  end if;
end $$;
revoke execute on function public.notify_listing_group(uuid, text, text, text, text) from public, anon, authenticated;

-- notify_applications now groups requests, approvals and denials, and the
-- other notices quote the keyword and drop a company's trailing period
-- ("Co., Ltd.." read badly).
create or replace function public.notify_applications() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare owner uuid; kw text; q text; co text; page text; grp text;
begin
  if current_setting('circuits.admin_kw', true) = 'on' then return coalesce(new, old); end if;
  if tg_op = 'DELETE' then
    owner := user_id_by_email(old.owner_email);
    perform notify_user(owner, 'Your "' || coalesce(old.keyword, 'keyword') || '" listing was removed',
      'Circuits.com removed the "' || coalesce(old.keyword, 'keyword') || '" listing for ' || rtrim(old.company, '.') ||
      E'.\n\nYour company page and account are not affected. Reply through the Contact page if you have questions.', '/portal');
    return old;
  end if;
  owner := user_id_by_email(new.owner_email);
  kw := coalesce(new.keyword, 'keyword');
  q := '"' || kw || '"';
  co := rtrim(coalesce(new.company, ''), '.');
  grp := coalesce(new.company_slug, new.company);
  if tg_op = 'INSERT' then
    perform notify_listing_group(owner, 'request', grp, new.company, kw);
    return new;
  end if;
  page := '/results?q=' || kw;
  if new.status = 'Approved' and old.status is distinct from 'Approved' then
    perform notify_listing_group(owner, 'live', grp, new.company, kw);
  elsif new.status = 'Denied' and old.status is distinct from 'Denied' then
    perform notify_listing_group(owner, 'denied', grp, new.company, kw);
  end if;
  if new.paused is distinct from old.paused and new.status is not distinct from old.status and is_staff() then
    perform notify_user(owner, case when new.paused then 'Your ' || q || ' listing is paused' else 'Your ' || q || ' listing is active again' end,
      case when new.paused then 'Circuits.com paused the ' || q || ' listing for ' || co || E'. It is hidden from search until it is resumed.\n\nReply through the Contact page if you have questions.'
           else 'The ' || q || ' listing for ' || co || ' is back in search results.' end, page);
  end if;
  if (new.badge is null) <> (old.badge is null) then
    perform notify_user(owner, case when new.badge is not null then 'Trust Badge added to ' || q else 'Trust Badge removed from ' || q end,
      case when new.badge is not null then 'Your ' || q || ' listing now shows the Trust Badge next to ' || co || '.'
           else 'The Trust Badge was removed from your ' || q || ' listing.' end, page);
  end if;
  if new.banner is distinct from old.banner then
    perform notify_user(owner, case when new.banner then 'Sponsor banner is on for ' || q else 'Sponsor banner is off for ' || q end,
      case when new.banner then co || ' now has the sponsor banner at the top of the ' || q || ' results.'
           else 'The sponsor banner on your ' || q || ' listing is off.' end, page);
  end if;
  if new.locked_position is distinct from old.locked_position then
    perform notify_user(owner, case when new.locked_position is not null then q || ' listing locked to spot #' || new.locked_position else q || ' listing is no longer locked' end,
      case when new.locked_position is not null then co || ' is now fixed at position ' || new.locked_position || ' in the ' || q || ' results.'
           else 'Your ' || q || ' listing now rotates with the others.' end, page);
  end if;
  return new;
end $function$;
