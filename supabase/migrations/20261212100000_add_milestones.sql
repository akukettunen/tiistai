-- Projektit step 2: milestones as the product timeline.
-- See docs/superpowers/specs/2026-12-11-projects-design.md ("Milestone").
--
-- Rules every writer (UI, MCP) must obey live here:
--   * a feature's stage follows milestone assignment (planned <-> shaped)
--   * a ticket under a feature takes the feature's milestone; only a loose
--     ticket carries its own
--   * milestone_added_at records when a ticket came under its current
--     milestone, and is not writable by hand
--   * a milestone starts when the first of its tickets goes in progress
--   * nothing can be added to a shipped milestone
--   * shipping is one function, ship_milestone
--
-- clock_timestamp() rather than now() is used for the two stamps that are
-- compared with each other (started_at, milestone_added_at), so that work done
-- within one transaction still orders correctly.

-- ---------------------------------------------------------------------------
-- 1. Tables and columns
-- ---------------------------------------------------------------------------

create table public.milestones (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null,
  name text not null check (char_length(name) between 1 and 80),
  description text not null default '',
  target_date date,
  started_at timestamptz,
  shipped_at timestamptz,
  -- [{ "text": string, "done": boolean }]
  checklist jsonb not null default '[]'::jsonb check (jsonb_typeof(checklist) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  foreign key (project_id, owner_id)
    references public.projects(id, owner_id) on delete cascade
);

alter table public.project_features
  add column milestone_id uuid,
  add constraint project_features_milestone_fkey
    foreign key (milestone_id, owner_id)
    references public.milestones(id, owner_id) on delete set null (milestone_id);

alter table public.tickets
  add column milestone_id uuid,
  add column milestone_added_at timestamptz,
  add constraint tickets_milestone_fkey
    foreign key (milestone_id, owner_id)
    references public.milestones(id, owner_id) on delete set null (milestone_id);

create index milestones_owner_idx on public.milestones(owner_id);
create index milestones_project_owner_idx on public.milestones(project_id, owner_id);
create index project_features_milestone_owner_idx on public.project_features(milestone_id, owner_id);
create index tickets_milestone_owner_idx on public.tickets(milestone_id, owner_id);

-- ---------------------------------------------------------------------------
-- 2. Milestone triggers
-- ---------------------------------------------------------------------------

create trigger milestones_touch before update on public.milestones
  for each row execute function public.projects_touch_updated_at();

-- A new milestone starts with the project's release checklist, unchecked.
create function public.milestones_before_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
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

create trigger milestones_before_write before insert or update on public.milestones
  for each row execute function public.milestones_before_write();

-- ---------------------------------------------------------------------------
-- 3. Feature triggers
-- ---------------------------------------------------------------------------

create function public.project_features_before_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  target public.milestones%rowtype;
  changed boolean := tg_op = 'INSERT' or new.milestone_id is distinct from old.milestone_id;
begin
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

create trigger project_features_before_write before insert or update on public.project_features
  for each row execute function public.project_features_before_write();

-- When a feature changes milestone, its tickets came under that milestone now.
create function public.project_features_after_milestone()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.milestone_id is not distinct from old.milestone_id then
    return null;
  end if;

  update public.tickets
  set milestone_added_at = case when new.milestone_id is null then null else clock_timestamp() end
  where feature_id = new.id;

  if new.milestone_id is not null and exists (
    select 1 from public.tickets where feature_id = new.id and status = 'in_progress'
  ) then
    update public.milestones set started_at = clock_timestamp()
    where id = new.milestone_id and started_at is null;
  end if;
  return null;
end;
$$;

create trigger project_features_after_milestone after update of milestone_id on public.project_features
  for each row execute function public.project_features_after_milestone();

-- ---------------------------------------------------------------------------
-- 4. Ticket triggers
-- ---------------------------------------------------------------------------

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
  if new.feature_id is not null
     and (tg_op = 'INSERT'
          or new.feature_id is distinct from old.feature_id
          or new.project_id is distinct from old.project_id)
     and not exists (
       select 1 from public.project_features f
       where f.id = new.feature_id and f.project_id = new.project_id
     ) then
    raise exception 'feature belongs to another project';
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

create or replace function public.tickets_after_status()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  effective uuid;
begin
  if new.status <> 'in_progress' then
    return null;
  end if;

  if new.feature_id is not null then
    update public.project_features
    set stage = 'building'
    where id = new.feature_id and stage in ('idea', 'shaped', 'planned');
    select f.milestone_id into effective from public.project_features f where f.id = new.feature_id;
  else
    effective := new.milestone_id;
  end if;

  if effective is not null then
    update public.milestones set started_at = clock_timestamp()
    where id = effective and started_at is null;
  end if;
  return null;
end;
$$;

drop trigger tickets_after_status on public.tickets;
create trigger tickets_after_status
  after insert or update of status, feature_id, milestone_id on public.tickets
  for each row execute function public.tickets_after_status();

-- ---------------------------------------------------------------------------
-- 5. Shipping
-- ---------------------------------------------------------------------------

-- Marks a milestone shipped. Finished features stay and become 'shipped';
-- every unfinished feature moves whole (done tickets included) to p_move_to,
-- or to no milestone when it is null, and so do open loose tickets. What is
-- left under the shipped milestone is finished work.
-- A feature is finished when its stage is 'shipped', or it has at least one
-- done ticket and no ticket outside done/cancelled.
create function public.ship_milestone(p_milestone uuid, p_move_to uuid default null)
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
    select * into target from public.milestones where id = p_move_to;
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

  update public.milestones
  set shipped_at = now(), started_at = coalesce(started_at, now())
  where id = p_milestone;
end;
$$;

revoke all on function public.ship_milestone(uuid, uuid) from public, anon;
grant execute on function public.ship_milestone(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Row level security
-- ---------------------------------------------------------------------------

alter table public.milestones enable row level security;

create policy "Owners can read milestones" on public.milestones for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "Owners can create milestones" on public.milestones for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "Owners can update milestones" on public.milestones for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "Owners can delete milestones" on public.milestones for delete to authenticated
  using ((select auth.uid()) = owner_id);

revoke all on public.milestones from anon;
grant select, insert, update, delete on public.milestones to authenticated;
