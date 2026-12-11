-- Assertions for the projects core schema. Runs inside a transaction that is
-- rolled back, so it leaves nothing behind. Any failed check raises.
begin;

do $$
declare
  owner uuid := (select id from auth.users order by created_at limit 1);
  p uuid;
  f uuid;
  t1 uuid; t2 uuid; t3 uuid; t4 uuid; tf uuid;
  tag uuid;
  n integer;
  s text;
  d date;
  ts timestamptz;
  failed boolean;
begin
  if owner is null then raise exception 'no auth user to own test rows'; end if;

  insert into public.projects (owner_id, name, key) values (owner, 'Test', 'ZZT') returning id into p;

  -- numbering and default status
  insert into public.tickets (owner_id, project_id, title) values (owner, p, 'a') returning id into t1;
  insert into public.tickets (owner_id, project_id, title) values (owner, p, 'b') returning id into t2;
  insert into public.tickets (owner_id, project_id, title) values (owner, p, 'c') returning id into t3;
  if (select array_agg(number order by number) from public.tickets where project_id = p) <> array[1,2,3] then
    raise exception 'numbers should be 1,2,3';
  end if;
  if exists (select 1 from public.tickets where project_id = p and status <> 'triage') then
    raise exception 'feature-less tickets should default to triage';
  end if;
  select next_ticket_number into n from public.projects where id = p;
  if n <> 4 then raise exception 'next_ticket_number should be 4, got %', n; end if;

  -- explicit status is kept
  insert into public.tickets (owner_id, project_id, title, status) values (owner, p, 'explicit', 'backlog') returning id into t4;
  select status into s from public.tickets where id = t4;
  if s <> 'backlog' then raise exception 'explicit status should be kept, got %', s; end if;

  -- ticket under a feature defaults to todo
  insert into public.project_features (owner_id, project_id, title) values (owner, p, 'F') returning id into f;
  insert into public.tickets (owner_id, project_id, title, feature_id) values (owner, p, 'under feature', f) returning id into tf;
  select status into s from public.tickets where id = tf;
  if s <> 'todo' then raise exception 'feature ticket should default to todo, got %', s; end if;

  -- in_progress moves the feature to building
  update public.tickets set status = 'in_progress' where id = tf;
  select stage into s from public.project_features where id = f;
  if s <> 'building' then raise exception 'feature should be building, got %', s; end if;

  -- a shipped feature is not pulled back to building
  update public.project_features set stage = 'shipped' where id = f;
  update public.tickets set status = 'todo' where id = tf;
  update public.tickets set status = 'in_progress' where id = tf;
  select stage into s from public.project_features where id = f;
  if s <> 'shipped' then raise exception 'shipped feature should stay shipped, got %', s; end if;

  -- completed_at
  update public.tickets set status = 'done' where id = t1;
  select completed_at into ts from public.tickets where id = t1;
  if ts is null then raise exception 'done should set completed_at'; end if;
  update public.tickets set status = 'todo' where id = t1;
  select completed_at into ts from public.tickets where id = t1;
  if ts is not null then raise exception 'leaving done should clear completed_at'; end if;
  update public.tickets set status = 'cancelled' where id = t1;
  select completed_at into ts from public.tickets where id = t1;
  if ts is null then raise exception 'cancelled should set completed_at'; end if;

  -- planned_week derived from planned_day (2026-12-16 is a Wednesday)
  update public.tickets set planned_day = '2026-12-16' where id = t2;
  select planned_week into d from public.tickets where id = t2;
  if d <> '2026-12-14' then raise exception 'planned_week should be 2026-12-14, got %', d; end if;

  -- numbers are never reused (5 tickets exist; delete #3, next is 6)
  delete from public.tickets where id = t3;
  insert into public.tickets (owner_id, project_id, title) values (owner, p, 'd') returning number into n;
  if n <> 6 then raise exception 'number should be 6 after a delete, got %', n; end if;

  -- a feature from another project is rejected
  declare p2 uuid; f2 uuid;
  begin
    insert into public.projects (owner_id, name, key) values (owner, 'Other', 'ZZO') returning id into p2;
    insert into public.project_features (owner_id, project_id, title) values (owner, p2, 'F2') returning id into f2;
    failed := false;
    begin
      insert into public.tickets (owner_id, project_id, title, feature_id) values (owner, p, 'wrong', f2);
    exception when others then failed := true;
    end;
    if not failed then raise exception 'feature from another project should be rejected'; end if;
  end;

  -- key is immutable
  failed := false;
  begin
    update public.projects set key = 'ZZU' where id = p;
  exception when others then failed := true;
  end;
  if not failed then raise exception 'changing key should raise'; end if;

  -- invalid and duplicate keys
  foreach s in array array['zz', 'TOOLONG', 'Z1', 'ZZT'] loop
    failed := false;
    begin
      insert into public.projects (owner_id, name, key) values (owner, 'Bad', s);
    exception when others then failed := true;
    end;
    if not failed then raise exception 'key % should be rejected', s; end if;
  end loop;

  -- deleting a feature keeps its tickets, detached
  delete from public.project_features where id = f;
  if not exists (select 1 from public.tickets where id = tf and feature_id is null) then
    raise exception 'ticket should survive feature delete with feature_id null';
  end if;

  -- tags: duplicate name (case-insensitive) rejected; deleting a tag keeps the ticket
  insert into public.project_tags (owner_id, project_id, name) values (owner, p, 'ui') returning id into tag;
  failed := false;
  begin
    insert into public.project_tags (owner_id, project_id, name) values (owner, p, 'UI');
  exception when others then failed := true;
  end;
  if not failed then raise exception 'duplicate tag name should be rejected'; end if;
  insert into public.ticket_tags (ticket_id, tag_id, owner_id) values (t2, tag, owner);
  delete from public.project_tags where id = tag;
  if exists (select 1 from public.ticket_tags where ticket_id = t2) then raise exception 'ticket_tags row should be gone'; end if;
  if not exists (select 1 from public.tickets where id = t2) then raise exception 'ticket should survive tag delete'; end if;

  -- numbering takes a row lock so concurrent inserts cannot share a number
  if position('for update' in lower(pg_get_functiondef('public.tickets_before_insert()'::regprocedure))) = 0 then
    raise exception 'ticket numbering must lock the project row';
  end if;

  -- as the signed-in app user: the ticket counter is not writable, but
  -- creating tickets (which bumps it through the trigger) and editing the
  -- project still work
  perform set_config('request.jwt.claims', json_build_object('sub', owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  failed := false;
  begin
    update public.projects set next_ticket_number = 1 where id = p;
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'app user should not be able to set next_ticket_number'; end if;
  failed := false;
  begin
    insert into public.projects (owner_id, name, key, next_ticket_number) values (owner, 'Bad', 'ZZC', 50);
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'app user should not be able to insert next_ticket_number'; end if;
  update public.projects set name = 'Renamed', archived_at = now() where id = p;
  -- logo: the app user can set a small PNG/WebP data URL and nothing else
  update public.projects set logo = 'data:image/png;base64,AAAA' where id = p;
  foreach s in array array['https://example.com/a.png', 'data:image/svg+xml;base64,AAAA',
                           'data:image/png;base64,' || repeat('A', 200000)] loop
    failed := false;
    begin
      update public.projects set logo = s where id = p;
    exception when check_violation then failed := true;
    end;
    if not failed then raise exception 'logo % should be rejected', left(s, 40); end if;
  end loop;
  update public.projects set logo = null where id = p;
  insert into public.tickets (owner_id, project_id, title) values (owner, p, 'as app user') returning number into n;
  if n <> 7 then raise exception 'app user ticket should get number 7, got %', n; end if;
  reset role;

  -- deleting the project removes everything in it
  insert into public.project_features (owner_id, project_id, title) values (owner, p, 'G');
  insert into public.project_tags (owner_id, project_id, name) values (owner, p, 'x');
  delete from public.projects where id = p;
  if exists (select 1 from public.tickets where project_id = p)
     or exists (select 1 from public.project_features where project_id = p)
     or exists (select 1 from public.project_tags where project_id = p) then
    raise exception 'project delete should cascade';
  end if;
end;
$$;

rollback;
