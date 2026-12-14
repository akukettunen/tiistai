-- A rejected or cancelled ticket goes back to the status it had before it was
-- handed to Claude. Rolled back: leaves nothing behind. Any failed check raises.
begin;

do $$
declare
  owner uuid := (select id from auth.users order by created_at limit 1);
  p uuid;
  t uuid;
  r public.tickets%rowtype;
begin
  insert into public.projects (owner_id, name, key, runner)
    values (owner, 'Test', 'ZZE', '{"local_folder": "/tmp/x"}') returning id into p;
  insert into public.tickets (owner_id, project_id, title, status)
    values (owner, p, 'a', 'backlog') returning id into t;

  -- handed over from backlog: remembered, in progress
  perform public.request_claude(t, 'run');
  select * into r from public.tickets where id = t;
  if r.status <> 'in_progress' or r.status_before_claude <> 'backlog' then
    raise exception 'handover should remember backlog: % %', r.status, r.status_before_claude;
  end if;

  -- the runner's own state changes (running, review, a requeue) keep what was remembered
  update public.tickets set claude_state = 'running', claude_request = null where id = t;
  update public.tickets set claude_state = 'queued' where id = t;
  update public.tickets set claude_state = 'review' where id = t;
  select * into r from public.tickets where id = t;
  if r.status <> 'in_review' or r.status_before_claude <> 'backlog' then
    raise exception 'review should keep backlog remembered: % %', r.status, r.status_before_claude;
  end if;

  -- rejected (the runner sets cancelled): back to backlog, forgotten
  update public.tickets set claude_state = 'cancelled' where id = t;
  select * into r from public.tickets where id = t;
  if r.status <> 'backlog' or r.status_before_claude is not null then
    raise exception 'reject should restore backlog: % %', r.status, r.status_before_claude;
  end if;

  -- handed over again from todo, then merged: done, forgotten
  update public.tickets set status = 'todo' where id = t;
  perform public.request_claude(t, 'run');
  update public.tickets set claude_state = 'merged', claude_request = null where id = t;
  select * into r from public.tickets where id = t;
  if r.status <> 'done' or r.status_before_claude is not null then
    raise exception 'merge should finish as done: % %', r.status, r.status_before_claude;
  end if;
end;
$$;

rollback;

-- As the app's role: the remembered status is not writable directly.
begin;
create temp table _t on commit drop as
  with o as (select id from auth.users order by created_at limit 1),
  p as (insert into public.projects (owner_id, name, key) select id, 'Test', 'ZZF' from o returning id, owner_id),
  t as (insert into public.tickets (owner_id, project_id, title) select owner_id, id, 'g' from p returning id, owner_id)
  select id, owner_id from t;
grant select on _t to authenticated;
select set_config('request.jwt.claims',
  json_build_object('role', 'authenticated', 'sub', (select owner_id from _t))::text, true);
set local role authenticated;
do $$
declare failed boolean := false;
begin
  begin
    update public.tickets set status_before_claude = 'done' where id = (select id from _t);
  exception when others then failed := true; end;
  if not failed then raise exception 'status_before_claude should not be writable by the app'; end if;
end $$;
rollback;
