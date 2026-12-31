-- Programme collections on the Global Project Directory (2026-12-26).
-- The first is the ALVEXIS Edge AI Challenge at circuits.com/alvexis-edge-ai-challenge:
-- a hand-written page, so its name is reserved and no account can claim it.
insert into public.reserved_handles (name) values ('alvexis-edge-ai-challenge') on conflict do nothing;

-- Membership is a badge, not a keyword (Jacob, 2026-12-26). A project owner
-- asks to join by setting program; only staff set program_ok, and any change
-- the owner makes to program drops the approval. An approved project wears
-- the blue "ALVEXIS AI Challenge" badge and is listed in the ALVEXIS
-- Showcase Directory (a block on the Challenge page). ponytail: one programme in
-- the check; the next one widens it.
alter table public.companies
  add column if not exists program text check (program in ('alvexis')),
  add column if not exists program_ok boolean not null default false;

create or replace function public.guard_talent_staff_fields()
 returns trigger language plpgsql security definer set search_path to 'public'
as $function$
begin
  if is_staff() then return new; end if;
  if tg_table_name = 'profiles' then new.talent_hidden := old.talent_hidden; new.talent_status := old.talent_status; end if;
  if tg_table_name = 'companies' then
    new.talent_access_until := old.talent_access_until;
    new.club_status := old.club_status;
    new.kind := old.kind;
    new.club_badge := old.club_badge;
    if new.program is distinct from old.program then new.program_ok := new.program is not null; else new.program_ok := old.program_ok; end if;
  end if;
  if tg_table_name = 'jobs' then new.paid_until := old.paid_until; end if;
  return new;
end $function$;

create or replace function public.guard_program_insert()
 returns trigger language plpgsql security definer set search_path to 'public'
as $function$
begin
  if not is_staff() then new.program_ok := new.program is not null; end if;
  return new;
end $function$;
drop trigger if exists companies_program_insert on public.companies;
create trigger companies_program_insert before insert on public.companies
  for each row execute function public.guard_program_insert();

-- a showcase request waits in To Review with the project applications
create or replace function public.admin_review_counts()
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
begin
  if not is_staff() then raise exception 'staff only' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object(
    'applications', (select count(*) from applications where status = 'Pending' and not is_club and not is_part),
    'upgrades', (select count(*) from upgrade_requests u where u.handled_at is null
                   and not exists (select 1 from companies c where c.slug = u.company_slug and c.kind = 'club')),
    'parts', (select count(*) from applications where status = 'Pending' and is_part and not is_club),
    'employment', (select count(*) from jobs where closed_at is null and paid_until is null)
                + (select count(*) from profiles where talent_listed and talent_status = 'Pending'),
    'clubapps', (select count(*) from companies where kind = 'club' and club_status = 'Pending')
              + (select count(*) from companies where kind = 'club' and program is not null and not program_ok),
    'rjail', (select count(*) from account_flags where status = 'jailed' and reviewed_at is null));
end $function$;

-- Test mode (Jacob, 2026-12-26): until PROGRAMS.alvexis.live is true in
-- store.js, only staff and whoever runs the alvexistech page see the
-- Challenge page, the showcase, the badge and the Join offer.
create or replace function public.program_preview_ok()
 returns boolean language sql stable security definer set search_path to 'public'
as $$
  select is_staff() or exists (select 1 from companies where handle = 'alvexistech' and owns_company(slug));
$$;
revoke execute on function public.program_preview_ok() from public, anon;
grant execute on function public.program_preview_ok() to authenticated;

-- Opting in is the approval (Jacob, 2026-12-31: the badge goes on every
-- project that opts in to the showcase). Owners can still only pick a
-- programme the check constraint allows, and leaving clears it. Applied as
-- program_opt_in_is_approval, which also approved the opt-ins waiting then.
