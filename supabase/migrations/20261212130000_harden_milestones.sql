-- Review fixes for milestones (20261212100000_add_milestones.sql).
--
--   1. A ticket could enter a shipped milestone through a feature that sits in
--      one. Now refused, like every other way in.
--   2. shipped_at could be written directly, skipping ship_milestone and
--      leaving unfinished work under a shipped milestone. Now only
--      ship_milestone can set it; clearing it (un-ship) stays a plain update.
--   3. A feature or ticket could be moved to another project, keeping a
--      milestone (or feature) of the old one. project_id is now fixed.
--   4. Shipping into a milestone that had not started could start it halfway
--      through the move, so carried-over tickets counted as "added after
--      start". A target started by the move now starts after it.

create or replace function public.milestones_before_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- ship_milestone announces itself with a transaction-local setting.
  if new.shipped_at is not null
     and (tg_op = 'INSERT' or old.shipped_at is null)
     and coalesce(current_setting('app.shipping_milestone', true), '') <> new.id::text then
    raise exception 'use ship_milestone to ship a milestone';
  end if;

  if tg_op = 'UPDATE' then
    if new.project_id is distinct from old.project_id then
      raise exception 'milestone cannot move to another project';
    end if;
    return new;
  end if;

  if new.checklist = '[]'::jsonb then
    select coalesce(
      jsonb_agg(jsonb_build_object('text', item.value, 'done', false) order by item.ordinality),
      '[]'::jsonb
    )
    into new.checklist
    from public.projects p,
         jsonb_array_elements_text(p.release_checklist) with ordinality as item(value, ordinality)
    where p.id = new.project_id;
  end if;
  return new;
end;
$$;

create or replace function public.project_features_before_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  target public.milestones%rowtype;
  changed boolean := tg_op = 'INSERT' or new.milestone_id is distinct from old.milestone_id;
begin
  if tg_op = 'UPDATE' and new.project_id is distinct from old.project_id then
    raise exception 'feature cannot move to another project';
  end if;

  if not changed then
    return new;
  end if;

  if new.milestone_id is not null then
    select * into target from public.milestones where id = new.milestone_id;
    if not found or target.project_id <> new.project_id then
      raise exception 'milestone belongs to another project';
    end if;
    if target.shipped_at is not null then
      raise exception 'milestone is shipped';
    end if;
    if (tg_op = 'INSERT' or old.milestone_id is null) and new.stage in ('idea', 'shaped') then
      new.stage := 'planned';
    end if;
  elsif tg_op = 'UPDATE' and new.stage = 'planned' then
    new.stage := 'shaped';
  end if;

  return new;
end;
$$;

create or replace function public.tickets_before_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  target public.milestones%rowtype;
  new_effective uuid;
  old_effective uuid;
begin
  if tg_op = 'UPDATE' and new.project_id is distinct from old.project_id then
    raise exception 'ticket cannot move to another project';
  end if;

  if new.feature_id is not null
     and (tg_op = 'INSERT' or new.feature_id is distinct from old.feature_id) then
    if not exists (
      select 1 from public.project_features f
      where f.id = new.feature_id and f.project_id = new.project_id
    ) then
      raise exception 'feature belongs to another project';
    end if;
    -- Joining a feature that sits in a shipped milestone would add to it.
    if exists (
      select 1 from public.project_features f
      join public.milestones m on m.id = f.milestone_id
      where f.id = new.feature_id and m.shipped_at is not null
    ) then
      raise exception 'milestone is shipped';
    end if;
  end if;

  if tg_op = 'UPDATE' and new.number is distinct from old.number then
    raise exception 'ticket number cannot be changed';
  end if;

  if new.planned_day is not null then
    new.planned_week := (date_trunc('week', new.planned_day::timestamp))::date;
  end if;

  if new.status in ('done', 'cancelled') then
    if new.completed_at is null then
      new.completed_at := now();
    end if;
  else
    new.completed_at := null;
  end if;

  -- Milestone. A ticket under a feature takes the feature's milestone.
  if new.feature_id is not null then
    new.milestone_id := null;
  end if;

  if new.milestone_id is not null
     and (tg_op = 'INSERT' or new.milestone_id is distinct from old.milestone_id) then
    select * into target from public.milestones where id = new.milestone_id;
    if not found or target.project_id <> new.project_id then
      raise exception 'milestone belongs to another project';
    end if;
    if target.shipped_at is not null then
      raise exception 'milestone is shipped';
    end if;
  end if;

  -- milestone_added_at is derived. A direct write is ignored; the feature
  -- trigger (one level deeper) is the only other writer.
  if tg_op = 'INSERT' then
    new.milestone_added_at := null;
  elsif pg_trigger_depth() = 1 then
    new.milestone_added_at := old.milestone_added_at;
  end if;

  if new.feature_id is not null then
    select f.milestone_id into new_effective from public.project_features f where f.id = new.feature_id;
  else
    new_effective := new.milestone_id;
  end if;

  if new_effective is null then
    new.milestone_added_at := null;
  elsif tg_op = 'INSERT' then
    new.milestone_added_at := clock_timestamp();
  elsif new.feature_id is distinct from old.feature_id
        or new.milestone_id is distinct from old.milestone_id then
    if old.feature_id is not null then
      select f.milestone_id into old_effective from public.project_features f where f.id = old.feature_id;
    else
      old_effective := old.milestone_id;
    end if;
    if new_effective is distinct from old_effective or new.milestone_added_at is null then
      new.milestone_added_at := clock_timestamp();
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.ship_milestone(p_milestone uuid, p_move_to uuid default null)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  source public.milestones%rowtype;
  target public.milestones%rowtype;
begin
  select * into source from public.milestones where id = p_milestone for update;
  if not found then
    raise exception 'milestone not found';
  end if;
  if source.shipped_at is not null then
    raise exception 'milestone is already shipped';
  end if;

  if p_move_to is not null then
    if p_move_to = p_milestone then
      raise exception 'unfinished work cannot move to the milestone being shipped';
    end if;
    select * into target from public.milestones where id = p_move_to for update;
    if not found or target.project_id <> source.project_id then
      raise exception 'milestone belongs to another project';
    end if;
    if target.shipped_at is not null then
      raise exception 'milestone is shipped';
    end if;
  end if;

  update public.project_features f
  set milestone_id = p_move_to
  where f.milestone_id = p_milestone
    and f.stage <> 'shipped'
    and not (
      exists (select 1 from public.tickets t where t.feature_id = f.id and t.status = 'done')
      and not exists (
        select 1 from public.tickets t
        where t.feature_id = f.id and t.status not in ('done', 'cancelled')
      )
    );

  update public.project_features
  set stage = 'shipped'
  where milestone_id = p_milestone and stage <> 'shipped';

  update public.tickets
  set milestone_id = p_move_to
  where milestone_id = p_milestone and status not in ('done', 'cancelled');

  -- A target that this move started begins now, after everything carried over
  -- has arrived, so that none of it counts as scope added after the start.
  if p_move_to is not null and target.started_at is null then
    update public.milestones set started_at = clock_timestamp()
    where id = p_move_to and started_at is not null;
  end if;

  perform set_config('app.shipping_milestone', p_milestone::text, true);
  update public.milestones
  set shipped_at = now(), started_at = coalesce(started_at, now())
  where id = p_milestone;
  perform set_config('app.shipping_milestone', '', true);
end;
$$;
