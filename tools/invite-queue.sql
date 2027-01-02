-- Paced invites for imported accounts (Jacob, 2026-12-30). Applied to
-- circuits-com as invite_queue.
--
-- Upload many makes each account with no email (auth function, defer) and
-- queue_invite() gives its invite a send time on its own: the more invites
-- are already waiting, the wider the gap (30 seconds for a handful, then 2,
-- then 3 minutes), so a big import does not hit the email provider's rate
-- limits. If the provider still answers "too many" (429), the auth
-- function calls invite_backoff(): that invite and every one behind it wait
-- ten more minutes. Every minute send_due_invites() hands the
-- auth function the invites that are due (kind invite_due), which mails a
-- one-time set-your-password link. The account's other emails (welcome,
-- keywords added) wait until a couple of minutes after its invite.
create table if not exists public.invite_queue (
  user_id uuid primary key references auth.users(id) on delete cascade,
  send_after timestamptz not null,
  sent_at timestamptz,
  created_at timestamptz not null default now());
alter table public.invite_queue enable row level security;

-- a notice for an account still waiting on its invite is emailed after it
create or replace function public.hold_until_invited()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare t timestamptz;
begin
  select send_after into t from invite_queue where user_id = new.user_id and sent_at is null;
  if t is not null then new.email_after := greatest(new.email_after, t + interval '2 minutes'); end if;
  return new;
end $$;
drop trigger if exists hold_until_invited_trg on public.notifications;
create trigger hold_until_invited_trg before insert on public.notifications
  for each row execute function public.hold_until_invited();

-- and the notices made before the invite was queued (the welcome) wait too
create or replace function public.invite_queued()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  update notifications set email_after = greatest(email_after, new.send_after + interval '2 minutes')
   where user_id = new.user_id and emailed_at is null;
  return new;
end $$;
drop trigger if exists invite_queued_trg on public.invite_queue;
create trigger invite_queued_trg after insert on public.invite_queue
  for each row execute function public.invite_queued();

create or replace function public.send_due_invites()
returns integer language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare r record; n int := 0;
begin
  for r in select user_id from invite_queue where sent_at is null and send_after <= now() order by send_after limit 5 loop
    perform net.http_post(
      url := 'https://ghpruernzhjwsgsezdyn.supabase.co/functions/v1/auth',
      body := jsonb_build_object('action', 'invite_due', 'user_id', r.user_id),
      headers := '{"Content-Type": "application/json"}'::jsonb);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.send_due_invites() from public, anon, authenticated;
select cron.unschedule('send-due-invites') where exists (select 1 from cron.job where jobname = 'send-due-invites');
select cron.schedule('send-due-invites', '* * * * *', 'select public.send_due_invites()');

create or replace function public.queue_invite(p_user uuid)
returns timestamptz language plpgsql security definer set search_path to 'public' as $$
declare waiting int; last timestamptz; gap interval; t timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext('invite_queue'));
  select count(*), max(send_after) into waiting, last from invite_queue where sent_at is null;
  gap := case when waiting < 5 then interval '30 seconds' when waiting < 30 then interval '2 minutes' else interval '3 minutes' end;
  t := greatest(now(), coalesce(last, now()) + gap);
  insert into invite_queue (user_id, send_after) values (p_user, t)
  on conflict (user_id) do update set send_after = excluded.send_after, sent_at = null;
  return t;
end $$;
revoke execute on function public.queue_invite(uuid) from public, anon, authenticated;

create or replace function public.invite_backoff(p_user uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  update invite_queue set sent_at = null, send_after = now() + interval '10 minutes' where user_id = p_user;
  update invite_queue set send_after = send_after + interval '10 minutes' where sent_at is null and user_id <> p_user;
  update notifications set email_after = greatest(email_after, now() + interval '12 minutes')
   where user_id = p_user and emailed_at is null;
end $$;
revoke execute on function public.invite_backoff(uuid) from public, anon, authenticated;

-- staff: how many invites are still waiting, and when the last goes out
create or replace function public.admin_invite_queue()
returns table(waiting int, last_at timestamptz) language sql stable security definer set search_path to 'public' as $$
  select count(*)::int, max(send_after) from invite_queue where sent_at is null and is_staff();
$$;
revoke execute on function public.admin_invite_queue() from public, anon;
grant execute on function public.admin_invite_queue() to authenticated;

-- Reminders resend (2026-12-31). The 03:23 run handed the notify function 50
-- confirmation reminders in one second; Resend allows 10 a second and 40 were
-- lost. notify v22 waits and retries on 429 and puts a failed reminder back
-- (sent_at null); send_account_nudges now posts every unsent reminder, not
-- only the rows it just made. Applied as nudges_resend_unsent, which also
-- reset that 03:23 batch so it goes again at the next :23.
-- (send_account_nudges' first loop became:)
--   insert into account_nudges (user_id, kind) select ... on conflict do nothing;
--   for r in select id from account_nudges where kind = 'confirm' and sent_at is null loop
--     perform net.http_post(... 'confirm_reminder' ...);
