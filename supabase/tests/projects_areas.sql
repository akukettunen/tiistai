-- Assertions for tag kinds (areas) and ticket checklists. Runs as the
-- signed-in app role inside a transaction that is rolled back, so it leaves
-- nothing behind and also exercises RLS and grants. Any failed check raises.
begin;

do $$
declare
  owner uuid := (select id from auth.users order by created_at limit 1);
  p uuid;
  label uuid; area uuid;
  t uuid;
  k text; j jsonb; failed boolean;
begin
  if owner is null then raise exception 'no auth user to own test rows'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', owner, 'role', 'authenticated')::text, true);
  set local role authenticated;

  insert into public.projects (owner_id, name, key) values (owner, 'Test', 'ZZA') returning id into p;

  -- a tag is a label unless it says otherwise
  insert into public.project_tags (owner_id, project_id, name) values (owner, p, 'Frontend') returning id into label;
  select kind into k from public.project_tags where id = label;
  if k <> 'label' then raise exception 'tag should default to label, got %', k; end if;

  insert into public.project_tags (owner_id, project_id, name, kind) values (owner, p, 'MCP', 'area') returning id into area;
  select kind into k from public.project_tags where id = area;
  if k <> 'area' then raise exception 'area tag should read back area, got %', k; end if;

  -- only the two kinds exist
  failed := false;
  begin
    insert into public.project_tags (owner_id, project_id, name, kind) values (owner, p, 'Other', 'other');
  exception when check_violation then failed := true;
  end;
  if not failed then raise exception 'unknown tag kind should be refused'; end if;

  -- names stay unique across both kinds
  failed := false;
  begin
    insert into public.project_tags (owner_id, project_id, name, kind) values (owner, p, 'frontend', 'area');
  exception when unique_violation then failed := true;
  end;
  if not failed then raise exception 'an area cannot share a name with a label'; end if;

  -- switching kind keeps the tag on its tickets
  insert into public.tickets (owner_id, project_id, title) values (owner, p, 't') returning id into t;
  insert into public.ticket_tags (ticket_id, tag_id, owner_id) values (t, label, owner);
  update public.project_tags set kind = 'area' where id = label;
  select kind into k from public.project_tags where id = label;
  if k <> 'area' then raise exception 'label should become an area, got %', k; end if;
  if not exists (select 1 from public.ticket_tags where ticket_id = t and tag_id = label) then
    raise exception 'switching kind should keep the tag on its ticket';
  end if;

  -- a ticket starts with no todos
  select checklist into j from public.tickets where id = t;
  if j <> '[]'::jsonb then raise exception 'new ticket checklist should be empty, got %', j; end if;

  update public.tickets set checklist = '[{"text":"a","done":true}]' where id = t;
  select checklist into j from public.tickets where id = t;
  if j <> '[{"text":"a","done":true}]'::jsonb then raise exception 'checklist should be kept, got %', j; end if;

  -- the checklist is a list
  failed := false;
  begin
    update public.tickets set checklist = '{}' where id = t;
  exception when check_violation then failed := true;
  end;
  if not failed then raise exception 'a non-array checklist should be refused'; end if;

  -- finishing a ticket leaves its todos alone
  update public.tickets set status = 'done' where id = t;
  select checklist into j from public.tickets where id = t;
  if j <> '[{"text":"a","done":true}]'::jsonb then raise exception 'done should not change the checklist, got %', j; end if;

  reset role;
end;
$$;

rollback;
