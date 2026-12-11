-- Assertions for milestones. Runs as the signed-in app role inside a
-- transaction that is rolled back, so it leaves nothing behind and also
-- exercises RLS and grants. Any failed check raises.
begin;

do $$
declare
  owner uuid := (select id from auth.users order by created_at limit 1);
  p uuid; p2 uuid;
  m uuid; n uuid; mo uuid; ms uuid; mt uuid; mz uuid;
  f1 uuid; fb uuid; fa uuid; fbb uuid; fc uuid; fd uuid; fe uuid;
  t uuid; t2 uuid; l1 uuid; ld uuid; lt uuid; bdone uuid;
  s text; ts timestamptz; ts2 timestamptz; j jsonb; failed boolean;
  features_before integer; tickets_before integer;
begin
  if owner is null then raise exception 'no auth user to own test rows'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', owner, 'role', 'authenticated')::text, true);
  set local role authenticated;

  insert into public.projects (owner_id, name, key, release_checklist)
    values (owner, 'Test', 'ZZT', '["A","B"]') returning id into p;

  -- checklist is copied from the project template
  insert into public.milestones (owner_id, project_id, name) values (owner, p, 'M') returning id into m;
  select checklist into j from public.milestones where id = m;
  if j <> '[{"text":"A","done":false},{"text":"B","done":false}]'::jsonb then
    raise exception 'checklist should come from the template, got %', j;
  end if;
  -- an explicit checklist is kept
  insert into public.milestones (owner_id, project_id, name, checklist)
    values (owner, p, 'N', '[{"text":"X","done":true}]') returning id into n;
  select checklist into j from public.milestones where id = n;
  if j <> '[{"text":"X","done":true}]'::jsonb then raise exception 'explicit checklist should be kept'; end if;

  -- feature stage follows milestone assignment
  insert into public.project_features (owner_id, project_id, title) values (owner, p, 'F1') returning id into f1;
  update public.project_features set milestone_id = m where id = f1;
  select stage into s from public.project_features where id = f1;
  if s <> 'planned' then raise exception 'assigned idea feature should be planned, got %', s; end if;
  update public.project_features set milestone_id = null where id = f1;
  select stage into s from public.project_features where id = f1;
  if s <> 'shaped' then raise exception 'unassigned planned feature should be shaped, got %', s; end if;
  insert into public.project_features (owner_id, project_id, title, stage) values (owner, p, 'FB', 'building') returning id into fb;
  update public.project_features set milestone_id = m where id = fb;
  select stage into s from public.project_features where id = fb;
  if s <> 'building' then raise exception 'building feature should stay building, got %', s; end if;
  update public.project_features set milestone_id = null where id = fb;

  -- a ticket under a feature takes the feature's milestone
  update public.project_features set milestone_id = m where id = f1;
  insert into public.tickets (owner_id, project_id, title, feature_id) values (owner, p, 't', f1) returning id into t;
  if not exists (select 1 from public.tickets where id = t and milestone_id is null and milestone_added_at is not null) then
    raise exception 'featured ticket should have milestone_added_at and no own milestone';
  end if;
  update public.tickets set milestone_id = n where id = t;
  if not exists (select 1 from public.tickets where id = t and milestone_id is null) then
    raise exception 'featured ticket cannot carry its own milestone';
  end if;

  -- a loose ticket can be tied to a milestone
  insert into public.tickets (owner_id, project_id, title) values (owner, p, 'loose') returning id into l1;
  if not exists (select 1 from public.tickets where id = l1 and milestone_added_at is null) then
    raise exception 'ticket with no milestone should have no milestone_added_at';
  end if;
  update public.tickets set milestone_id = m where id = l1;
  if not exists (select 1 from public.tickets where id = l1 and milestone_id = m and milestone_added_at is not null) then
    raise exception 'loose ticket should be in the milestone with milestone_added_at';
  end if;

  -- milestone_added_at is not writable by hand
  select milestone_added_at into ts from public.tickets where id = t;
  update public.tickets set milestone_added_at = '2000-01-01' where id = t;
  select milestone_added_at into ts2 from public.tickets where id = t;
  if ts2 <> ts then raise exception 'milestone_added_at should not be writable directly'; end if;

  -- moving the feature re-stamps its tickets; removing it clears them
  update public.project_features set milestone_id = n where id = f1;
  select milestone_added_at into ts2 from public.tickets where id = t;
  if ts2 is null or ts2 <= ts then raise exception 'moving the feature should re-stamp its tickets'; end if;
  update public.project_features set milestone_id = null where id = f1;
  if not exists (select 1 from public.tickets where id = t and milestone_added_at is null) then
    raise exception 'removing the feature from a milestone should clear milestone_added_at';
  end if;
  update public.project_features set milestone_id = m where id = f1;

  -- started_at is set by the first ticket in progress, once
  if (select started_at from public.milestones where id = m) is not null then raise exception 'should not be started yet'; end if;
  update public.tickets set status = 'in_progress' where id = t;
  select started_at into ts from public.milestones where id = m;
  if ts is null then raise exception 'first in-progress ticket should start the milestone'; end if;
  update public.tickets set status = 'in_progress' where id = l1;
  select started_at into ts2 from public.milestones where id = m;
  if ts2 <> ts then raise exception 'started_at should not move'; end if;
  -- a ticket added after the start is stamped later than started_at
  insert into public.tickets (owner_id, project_id, title, feature_id) values (owner, p, 'late', f1) returning id into t2;
  if (select milestone_added_at from public.tickets where id = t2) <= ts then
    raise exception 'ticket added after start should be stamped after started_at';
  end if;

  -- a milestone from another project is rejected
  insert into public.projects (owner_id, name, key) values (owner, 'Other', 'ZZO') returning id into p2;
  insert into public.milestones (owner_id, project_id, name) values (owner, p2, 'MO') returning id into mo;
  failed := false;
  begin update public.project_features set milestone_id = mo where id = fb;
  exception when others then failed := true; end;
  if not failed then raise exception 'feature: milestone from another project should be rejected'; end if;
  failed := false;
  begin insert into public.tickets (owner_id, project_id, title, milestone_id) values (owner, p, 'x', mo);
  exception when others then failed := true; end;
  if not failed then raise exception 'ticket: milestone from another project should be rejected'; end if;

  -- shipping ---------------------------------------------------------------
  insert into public.milestones (owner_id, project_id, name) values (owner, p, 'Ship') returning id into ms;
  insert into public.milestones (owner_id, project_id, name) values (owner, p, 'Target') returning id into mt;
  insert into public.project_features (owner_id, project_id, title, milestone_id) values (owner, p, 'A done+cancelled', ms) returning id into fa;
  insert into public.tickets (owner_id, project_id, title, feature_id, status) values (owner, p, 'a1', fa, 'done'), (owner, p, 'a2', fa, 'cancelled');
  insert into public.project_features (owner_id, project_id, title, milestone_id) values (owner, p, 'B done+todo', ms) returning id into fbb;
  insert into public.tickets (owner_id, project_id, title, feature_id, status) values (owner, p, 'b1', fbb, 'done') returning id into bdone;
  insert into public.tickets (owner_id, project_id, title, feature_id) values (owner, p, 'b2', fbb);
  insert into public.project_features (owner_id, project_id, title, stage, milestone_id) values (owner, p, 'C shipped', 'shipped', ms) returning id into fc;
  insert into public.project_features (owner_id, project_id, title, milestone_id) values (owner, p, 'D empty', ms) returning id into fd;
  select stage into s from public.project_features where id = fd;
  if s <> 'planned' then raise exception 'feature created in a milestone should be planned, got %', s; end if;
  insert into public.tickets (owner_id, project_id, title, milestone_id, status) values (owner, p, 'loose done', ms, 'done') returning id into ld;
  insert into public.tickets (owner_id, project_id, title, milestone_id) values (owner, p, 'loose todo', ms) returning id into lt;

  perform public.ship_milestone(ms, mt);

  if (select shipped_at from public.milestones where id = ms) is null then raise exception 'ship should set shipped_at'; end if;
  if exists (select 1 from public.project_features where id in (fa, fc) and (milestone_id is distinct from ms or stage <> 'shipped')) then
    raise exception 'finished features should stay in the shipped milestone as shipped';
  end if;
  if exists (select 1 from public.project_features where id in (fbb, fd) and milestone_id is distinct from mt) then
    raise exception 'unfinished features should move to the target';
  end if;
  if exists (select 1 from public.project_features where id in (fbb, fd) and stage = 'shipped') then
    raise exception 'unfinished features should not be shipped';
  end if;
  if not exists (select 1 from public.tickets where id = bdone and feature_id = fbb and status = 'done') then
    raise exception 'a moved feature keeps its done tickets';
  end if;
  if not exists (select 1 from public.tickets where id = ld and milestone_id = ms) then raise exception 'done loose ticket should stay'; end if;
  if not exists (select 1 from public.tickets where id = lt and milestone_id = mt) then raise exception 'open loose ticket should move'; end if;
  -- nothing unfinished is left under the shipped milestone
  if exists (
    select 1 from public.tickets tk left join public.project_features f on f.id = tk.feature_id
    where coalesce(f.milestone_id, tk.milestone_id) = ms and tk.status not in ('done', 'cancelled')
  ) then raise exception 'no open ticket may remain under a shipped milestone'; end if;

  -- shipping with no target sends unfinished work to Myöhemmin
  insert into public.milestones (owner_id, project_id, name) values (owner, p, 'Z') returning id into mz;
  insert into public.project_features (owner_id, project_id, title, milestone_id) values (owner, p, 'E empty', mz) returning id into fe;
  perform public.ship_milestone(mz);
  if not exists (select 1 from public.project_features where id = fe and milestone_id is null and stage = 'shaped') then
    raise exception 'with no target, unfinished features go to no milestone as shaped';
  end if;

  -- a shipped milestone is closed
  failed := false;
  begin update public.project_features set milestone_id = ms where id = fe;
  exception when others then failed := sqlerrm like '%milestone is shipped%'; end;
  if not failed then raise exception 'adding a feature to a shipped milestone should be refused'; end if;
  failed := false;
  begin update public.tickets set milestone_id = ms where id = lt;
  exception when others then failed := sqlerrm like '%milestone is shipped%'; end;
  if not failed then raise exception 'adding a ticket to a shipped milestone should be refused'; end if;
  failed := false;
  begin perform public.ship_milestone(ms);
  exception when others then failed := true; end;
  if not failed then raise exception 'shipping twice should raise'; end if;
  failed := false;
  begin perform public.ship_milestone(mt, ms);
  exception when others then failed := sqlerrm like '%milestone is shipped%'; end;
  if not failed then raise exception 'a shipped milestone cannot be the target'; end if;
  failed := false;
  begin perform public.ship_milestone(mt, mt);
  exception when others then failed := true; end;
  if not failed then raise exception 'a milestone cannot be its own target'; end if;
  failed := false;
  begin perform public.ship_milestone(mt, mo);
  exception when others then failed := true; end;
  if not failed then raise exception 'a target in another project should raise'; end if;
  -- rows already under a shipped milestone can still be edited
  update public.project_features set title = 'A renamed' where id = fa;
  update public.tickets set title = 'loose done renamed' where id = ld;

  -- un-ship
  update public.milestones set shipped_at = null where id = ms;
  if not exists (select 1 from public.project_features where id = fbb and milestone_id = mt) then
    raise exception 'un-shipping should not move features back';
  end if;

  -- ticking a checklist item
  update public.milestones set checklist = '[{"text":"A","done":true},{"text":"B","done":false}]' where id = mt;
  failed := false;
  begin update public.milestones set checklist = '{"not":"an array"}' where id = mt;
  exception when others then failed := true; end;
  if not failed then raise exception 'checklist must be an array'; end if;

  -- deleting a milestone deletes nothing else
  select count(*) into features_before from public.project_features where project_id = p;
  select count(*) into tickets_before from public.tickets where project_id = p;
  delete from public.milestones where id = mt;
  if (select count(*) from public.project_features where project_id = p) <> features_before
     or (select count(*) from public.tickets where project_id = p) <> tickets_before then
    raise exception 'deleting a milestone must not delete features or tickets';
  end if;
  if exists (select 1 from public.project_features where id in (fbb, fd) and (milestone_id is not null or stage <> 'shaped')) then
    raise exception 'features of a deleted milestone go to no milestone as shaped';
  end if;
  if not exists (select 1 from public.tickets where id = lt and milestone_id is null and milestone_added_at is null) then
    raise exception 'loose ticket of a deleted milestone loses it';
  end if;
  if not exists (select 1 from public.tickets where id = bdone and milestone_added_at is null) then
    raise exception 'tickets of a feature whose milestone was deleted lose milestone_added_at';
  end if;

  -- deleting a feature clears its tickets' stamp
  delete from public.project_features where id = f1;
  if not exists (select 1 from public.tickets where id = t and feature_id is null and milestone_added_at is null) then
    raise exception 'ticket detached by feature delete should have no milestone_added_at';
  end if;

  -- review fixes (20261212130000_harden_milestones.sql) ----------------------
  declare
    hs uuid; hfrom uuid; hto uuid; hx uuid; hf uuid; ho uuid; hm uuid; ht uuid; hl uuid;
  begin
    -- a ticket cannot enter a shipped milestone through a feature in it
    insert into public.milestones (owner_id, project_id, name) values (owner, p, 'HS') returning id into hs;
    insert into public.project_features (owner_id, project_id, title, stage, milestone_id)
      values (owner, p, 'shipped f', 'shipped', hs) returning id into hf;
    insert into public.project_features (owner_id, project_id, title) values (owner, p, 'other f') returning id into ho;
    insert into public.tickets (owner_id, project_id, title, feature_id) values (owner, p, 'ht', ho) returning id into ht;
    perform public.ship_milestone(hs);
    failed := false;
    begin insert into public.tickets (owner_id, project_id, title, feature_id) values (owner, p, 'late', hf);
    exception when others then failed := sqlerrm like '%milestone is shipped%'; end;
    if not failed then raise exception 'a ticket cannot be created under a feature in a shipped milestone'; end if;
    failed := false;
    begin update public.tickets set feature_id = hf where id = ht;
    exception when others then failed := sqlerrm like '%milestone is shipped%'; end;
    if not failed then raise exception 'a ticket cannot move to a feature in a shipped milestone'; end if;

    -- only ship_milestone ships; un-ship and re-ship still work
    insert into public.milestones (owner_id, project_id, name) values (owner, p, 'HX') returning id into hx;
    failed := false;
    begin update public.milestones set shipped_at = now() where id = hx;
    exception when others then failed := true; end;
    if not failed then raise exception 'shipped_at must not be writable directly'; end if;
    failed := false;
    begin insert into public.milestones (owner_id, project_id, name, shipped_at) values (owner, p, 'HY', now());
    exception when others then failed := true; end;
    if not failed then raise exception 'a milestone cannot be created shipped'; end if;
    update public.milestones set shipped_at = null where id = hs;
    update public.milestones set name = 'HS2' where id = hs;
    perform public.ship_milestone(hs);
    update public.milestones set name = 'HS3' where id = hs;
    failed := false;
    begin update public.milestones set shipped_at = now() where id = hx;
    exception when others then failed := true; end;
    if not failed then raise exception 'shipping one milestone must not unlock direct writes'; end if;

    -- project_id is fixed
    insert into public.tickets (owner_id, project_id, title, milestone_id) values (owner, p, 'hl', hx) returning id into hl;
    failed := false;
    begin update public.tickets set project_id = p2 where id = hl;
    exception when others then failed := true; end;
    if not failed then raise exception 'a ticket cannot move to another project'; end if;
    failed := false;
    begin update public.project_features set project_id = p2 where id = ho;
    exception when others then failed := true; end;
    if not failed then raise exception 'a feature cannot move to another project'; end if;

    -- shipping into a target that has not started: carried-over work is not "added after start"
    insert into public.milestones (owner_id, project_id, name) values (owner, p, 'From') returning id into hfrom;
    insert into public.milestones (owner_id, project_id, name) values (owner, p, 'To') returning id into hto;
    insert into public.project_features (owner_id, project_id, title, milestone_id) values (owner, p, 'moving a', hfrom) returning id into hm;
    insert into public.tickets (owner_id, project_id, title, feature_id, status) values (owner, p, 'wip', hm, 'in_progress');
    insert into public.project_features (owner_id, project_id, title, milestone_id) values (owner, p, 'moving b', hfrom) returning id into hm;
    insert into public.tickets (owner_id, project_id, title, feature_id) values (owner, p, 'todo', hm);
    insert into public.tickets (owner_id, project_id, title, milestone_id, status) values (owner, p, 'loose', hfrom, 'todo');
    perform public.ship_milestone(hfrom, hto);
    select started_at into ts from public.milestones where id = hto;
    if ts is null then raise exception 'a target that receives in-progress work should be started'; end if;
    if exists (
      select 1 from public.tickets tk left join public.project_features f on f.id = tk.feature_id
      where coalesce(f.milestone_id, tk.milestone_id) = hto and tk.milestone_added_at > ts
    ) then raise exception 'carried-over tickets must not count as added after start'; end if;
    -- a ticket added afterwards does count
    insert into public.tickets (owner_id, project_id, title, feature_id) values (owner, p, 'new scope', hm) returning id into ht;
    if (select milestone_added_at from public.tickets where id = ht) <= ts then
      raise exception 'a ticket added after the move should count as added';
    end if;
  end;

  -- deleting the project removes its milestones
  delete from public.projects where id = p;
  if exists (select 1 from public.milestones where project_id = p) then raise exception 'project delete should cascade to milestones'; end if;

  reset role;
end;
$$;

rollback;
