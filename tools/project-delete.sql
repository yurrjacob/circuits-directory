-- Projects (Jacob, 2026-12-30). Applied to circuits-com as project_delete.
--
-- An owner deletes their own project page by typing its name. The tables
-- that hang off companies cascade; listings and upgrade requests do not.
create or replace function public.delete_own_project(p_slug text, p_name text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare co companies%rowtype;
begin
  select * into co from companies where slug = p_slug;
  if not found or co.kind is distinct from 'club' or not owns_company(p_slug) then
    raise exception 'That project is not yours to delete.' using errcode = 'insufficient_privilege';
  end if;
  if lower(trim(coalesce(p_name, ''))) <> lower(trim(co.name)) then
    raise exception 'Type the project name exactly to delete it.' using errcode = 'check_violation';
  end if;
  delete from applications where company_slug = p_slug;
  delete from upgrade_requests where company_slug = p_slug;
  delete from companies where slug = p_slug;
  insert into security_log (actor, action, target, detail)
  values (auth_email(), 'delete_own_project', p_slug, jsonb_build_object('name', co.name));
end $$;
revoke execute on function public.delete_own_project(text, text) from public, anon;
grant execute on function public.delete_own_project(text, text) to authenticated;

-- A project holds at most 10 keywords, whoever adds them (staff included).
create or replace function public.club_keyword_cap()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(new.is_part, false) or new.company_slug is null
     or not exists (select 1 from companies where slug = new.company_slug and kind = 'club') then return new; end if;
  if (select count(*) from applications where company_slug = new.company_slug
        and status in ('Pending', 'Approved') and not coalesce(is_part, false)) >= 10 then
    raise exception 'free_limit_project' using errcode = 'check_violation', hint = 'A project can have at most 10 keywords.';
  end if;
  return new;
end $$;
drop trigger if exists club_keyword_cap_trg on public.applications;
create trigger club_keyword_cap_trg before insert on public.applications
  for each row execute function public.club_keyword_cap();
