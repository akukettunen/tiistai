-- Assertions for the Claude runner schema. Runs inside a transaction that is
-- rolled back, so it leaves nothing behind. Any failed check raises.
-- Runs as the database owner; request_claude is security invoker, so the
-- owner-only RLS paths are covered by the policies, not here.
begin;

do $$
declare
  owner uuid := (select id from auth.users order by created_at limit 1);
  p uuid;
  t uuid;
  r public.tickets%rowtype;
  failed boolean;
  n integer;
begin
  if owner is null then raise exception 'no auth user to own test rows'; end if;

  insert into public.projects (owner_id, name, key) values (owner, 'Test', 'ZZC') returning id into p;
  insert into public.tickets (owner_id, project_id, title) values (owner, p, 'a') returning id into t;

  -- no local folder → run refused
  failed := false;
  begin perform public.request_claude(t, 'run'); exception when others then failed := true; end;
  if not failed then raise exception 'run without a local folder should fail'; end if;

  update public.projects set runner = '{"local_folder": "/tmp/x", "default_cost_cap": 5}' where id = p;

  -- run: queued, request, status, message, model and cap
  perform public.request_claude(t, 'run', 'tee näin', 'claude-haiku-5-5');
  select * into r from public.tickets where id = t;
  if r.claude_state <> 'queued' or r.claude_request <> 'run' or r.status <> 'in_progress' then
    raise exception 'run should queue: % % %', r.claude_state, r.claude_request, r.status;
  end if;
  if r.claude_model <> 'claude-haiku-5-5' or r.claude_cost_cap <> 5 then
    raise exception 'model/cap wrong: % %', r.claude_model, r.claude_cost_cap;
  end if;
  select count(*) into n from public.ticket_messages where ticket_id = t and author = 'developer' and body = 'tee näin';
  if n <> 1 then raise exception 'developer message missing'; end if;

  -- second request while one is pending → refused
  failed := false;
  begin perform public.request_claude(t, 'run'); exception when others then failed := true; end;
  if not failed then raise exception 'second request while pending should fail'; end if;

  -- merge from queued → refused
  failed := false;
  begin perform public.request_claude(t, 'merge'); exception when others then failed := true; end;
  if not failed then raise exception 'merge from queued should fail'; end if;

  -- cancel from queued → cancelled directly
  perform public.request_claude(t, 'cancel');
  select * into r from public.tickets where id = t;
  if r.claude_state <> 'cancelled' or r.claude_request is not null then
    raise exception 'cancel from queued should cancel: % %', r.claude_state, r.claude_request;
  end if;

  -- cancel from running → request only
  update public.tickets set claude_state = 'running', claude_request = null where id = t;
  perform public.request_claude(t, 'cancel');
  select * into r from public.tickets where id = t;
  if r.claude_state <> 'running' or r.claude_request <> 'cancel' then
    raise exception 'cancel from running should request: % %', r.claude_state, r.claude_request;
  end if;

  -- review: merge
  update public.tickets set claude_state = 'review', claude_request = null where id = t;
  if (select status from public.tickets where id = t) <> 'in_review' then
    raise exception 'review should be in_review';
  end if;
  perform public.request_claude(t, 'merge');
  select * into r from public.tickets where id = t;
  if r.claude_state <> 'merging' or r.claude_request <> 'merge' then
    raise exception 'merge from review: % %', r.claude_state, r.claude_request;
  end if;

  -- preview from review leaves the state
  update public.tickets set claude_state = 'review', claude_request = null where id = t;
  perform public.request_claude(t, 'preview');
  select * into r from public.tickets where id = t;
  if r.claude_state <> 'review' or r.preview_requested_at is null or r.claude_request <> 'preview' then
    raise exception 'preview from review: % %', r.claude_state, r.preview_requested_at;
  end if;

  -- apply_migration only from needs_input/migration
  update public.tickets set claude_state = 'needs_input', claude_input_kind = 'question', claude_request = null where id = t;
  failed := false;
  begin perform public.request_claude(t, 'apply_migration'); exception when others then failed := true; end;
  if not failed then raise exception 'apply_migration from a question should fail'; end if;
  update public.tickets set claude_input_kind = 'migration' where id = t;
  perform public.request_claude(t, 'apply_migration');
  select * into r from public.tickets where id = t;
  if r.claude_state <> 'queued' or r.claude_request <> 'apply_migration' then
    raise exception 'apply_migration: % %', r.claude_state, r.claude_request;
  end if;

  -- cost cap: spent ≥ cap refuses run; a higher cap lets it through
  update public.tickets set claude_state = 'failed', claude_request = null where id = t;
  insert into public.ticket_runs (owner_id, ticket_id, kind, cost_usd, state) values (owner, t, 'build', 5, 'failed');
  failed := false;
  begin perform public.request_claude(t, 'run'); exception when others then failed := true; end;
  if not failed then raise exception 'run over the cap should fail'; end if;
  perform public.request_claude(t, 'run', null, null, 8);
  if (select claude_cost_cap from public.tickets where id = t) <> 8 then
    raise exception 'raised cap not stored';
  end if;

  -- merged → done with completed_at
  update public.tickets set claude_state = 'merged', claude_request = null where id = t;
  select * into r from public.tickets where id = t;
  if r.status <> 'done' or r.completed_at is null then
    raise exception 'merged should be done: % %', r.status, r.completed_at;
  end if;

  -- anon has nothing on the new tables
  if has_table_privilege('anon', 'public.ticket_runs', 'select')
     or has_table_privilege('anon', 'public.ticket_messages', 'select') then
    raise exception 'anon should not read runs or messages';
  end if;
  if has_table_privilege('authenticated', 'public.ticket_runs', 'insert') then
    raise exception 'authenticated should not write runs';
  end if;
end;
$$;

rollback;

-- As the app's role: claude_* columns are writable only through request_claude,
-- and the developer cannot post as Claude.
begin;
create temp table _ids on commit drop as
  with o as (select id from auth.users order by created_at limit 1),
  p as (insert into public.projects (owner_id, name, key, runner)
        select id, 'Test', 'ZZD', '{"local_folder":"/tmp/x"}' from o returning id, owner_id)
  select p.id as project_id, p.owner_id from p;
create temp table _t on commit drop as
  with t as (insert into public.tickets (owner_id, project_id, title)
             select owner_id, project_id, 'g' from _ids returning id) select id from t;
grant select on _ids, _t to authenticated;
select set_config('request.jwt.claims',
  json_build_object('role', 'authenticated', 'sub', (select owner_id from _ids))::text, true);
set local role authenticated;
do $$
declare t uuid := (select id from _t); failed boolean := false;
begin
  begin update public.tickets set claude_state = 'merged' where id = t; exception when others then failed := true; end;
  if not failed then raise exception 'direct claude_state write should fail for authenticated'; end if;
  perform public.request_claude(t, 'run');
  if (select claude_state from public.tickets where id = t) <> 'queued' then raise exception 'rpc should queue'; end if;
  update public.tickets set title = 'ok' where id = t;
  failed := false;
  begin
    insert into public.ticket_messages (owner_id, ticket_id, author, body)
    select owner_id, t, 'claude', 'x' from public.tickets where id = t;
  exception when others then failed := true; end;
  if not failed then raise exception 'authenticated should not post as claude'; end if;
end $$;
rollback;
