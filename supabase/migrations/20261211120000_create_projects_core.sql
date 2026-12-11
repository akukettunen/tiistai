-- Projektit: a solo-developer workflow next to personal boards.
-- Core: projects, features, tickets and tags. Milestones come later.
-- See docs/superpowers/specs/2026-12-11-projects-design.md.
--
-- Rules that must hold for every writer (UI, MCP) live in triggers here:
-- ticket numbering, default status, completed_at, planned_week, and a
-- feature moving to 'building' when one of its tickets goes in progress.

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  key text not null check (key ~ '^[A-Z]{2,5}$'),
  color text not null default '#6161ff',
  description text not null default '',
  repo_url text not null default '',
  phase text not null default 'idea'
    check (phase in ('idea', 'building', 'live', 'on_hold')),
  release_checklist jsonb not null default '[]'::jsonb,
  next_ticket_number integer not null default 1,
  position integer not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  unique (owner_id, key)
);

create table public.project_features (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null,
  title text not null check (char_length(title) between 1 and 240),
  description jsonb not null default '{"type":"doc","content":[{"type":"paragraph"}]}'::jsonb,
  stage text not null default 'idea'
    check (stage in ('idea', 'shaped', 'planned', 'building', 'shipped')),
  scope text not null default 'must' check (scope in ('must', 'nice')),
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  foreign key (project_id, owner_id)
    references public.projects(id, owner_id) on delete cascade
);

create table public.project_tags (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null,
  name text not null check (char_length(name) between 1 and 40),
  color text not null default '#8b8998',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  foreign key (project_id, owner_id)
    references public.projects(id, owner_id) on delete cascade
);

create unique index project_tags_project_name_key
  on public.project_tags(project_id, lower(name));

create table public.tickets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null,
  number integer not null,
  title text not null check (char_length(title) between 1 and 240),
  description jsonb not null default '{"type":"doc","content":[{"type":"paragraph"}]}'::jsonb,
  -- No default: the insert trigger picks 'todo' or 'triage' when it is null.
  status text not null
    check (status in ('triage', 'backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled')),
  type text not null default 'feature' check (type in ('feature', 'bug', 'chore')),
  priority text not null default 'medium'
    check (priority in ('low', 'medium', 'high', 'urgent')),
  feature_id uuid,
  branch text not null default '',
  pr_url text not null default '',
  planned_week date,
  planned_day date,
  completed_at timestamptz,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  unique (project_id, number),
  constraint tickets_planned_week_is_monday
    check (planned_week is null or extract(isodow from planned_week) = 1),
  foreign key (project_id, owner_id)
    references public.projects(id, owner_id) on delete cascade,
  foreign key (feature_id, owner_id)
    references public.project_features(id, owner_id) on delete set null (feature_id)
);

create table public.ticket_tags (
  ticket_id uuid not null,
  tag_id uuid not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  primary key (ticket_id, tag_id),
  foreign key (ticket_id, owner_id)
    references public.tickets(id, owner_id) on delete cascade,
  foreign key (tag_id, owner_id)
    references public.project_tags(id, owner_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- 2. Indexes
-- ---------------------------------------------------------------------------

create index projects_owner_position_idx on public.projects(owner_id, position);
create index project_features_owner_idx on public.project_features(owner_id);
create index project_features_project_owner_idx on public.project_features(project_id, owner_id);
create index project_tags_owner_idx on public.project_tags(owner_id);
create index project_tags_project_owner_idx on public.project_tags(project_id, owner_id);
create index tickets_owner_idx on public.tickets(owner_id);
create index tickets_project_owner_idx on public.tickets(project_id, owner_id);
create index tickets_project_status_idx on public.tickets(project_id, status);
create index tickets_feature_owner_idx on public.tickets(feature_id, owner_id);
create index tickets_owner_planned_week_idx on public.tickets(owner_id, planned_week);
create index tickets_owner_planned_day_idx on public.tickets(owner_id, planned_day);
create index ticket_tags_owner_idx on public.ticket_tags(owner_id);
create index ticket_tags_ticket_owner_idx on public.ticket_tags(ticket_id, owner_id);
create index ticket_tags_tag_owner_idx on public.ticket_tags(tag_id, owner_id);

-- ---------------------------------------------------------------------------
-- 3. Triggers
-- ---------------------------------------------------------------------------

create function public.projects_touch_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger projects_touch before update on public.projects
  for each row execute function public.projects_touch_updated_at();
create trigger project_features_touch before update on public.project_features
  for each row execute function public.projects_touch_updated_at();
create trigger project_tags_touch before update on public.project_tags
  for each row execute function public.projects_touch_updated_at();
create trigger tickets_touch before update on public.tickets
  for each row execute function public.projects_touch_updated_at();

-- A project's key is part of every ticket key (TII-42); it never changes.
create function public.projects_key_immutable()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.key is distinct from old.key then
    raise exception 'project key cannot be changed';
  end if;
  return new;
end;
$$;

create trigger projects_key_immutable before update on public.projects
  for each row execute function public.projects_key_immutable();

-- Numbers the ticket from the project's counter and picks the default status.
-- SECURITY DEFINER so the counter can be bumped even though the app is not
-- granted UPDATE on next_ticket_number; it only touches the caller's own
-- project because the composite foreign key ties project_id to owner_id.
create function public.tickets_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  next_number integer;
begin
  select p.next_ticket_number into next_number
  from public.projects p
  where p.id = new.project_id and p.owner_id = new.owner_id
  for update;

  if next_number is null then
    raise exception 'project not found';
  end if;

  new.number := next_number;
  update public.projects set next_ticket_number = next_number + 1
  where id = new.project_id;

  if new.status is null then
    new.status := case when new.feature_id is not null then 'todo' else 'triage' end;
  end if;

  return new;
end;
$$;

revoke all on function public.tickets_before_insert() from public, anon, authenticated;

create trigger tickets_before_insert before insert on public.tickets
  for each row execute function public.tickets_before_insert();

-- Keeps planned_week and completed_at in step, and checks the feature
-- belongs to the same project.
create function public.tickets_before_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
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

  return new;
end;
$$;

-- Named to sort after tickets_before_insert, which fills in status first.
create trigger tickets_before_write before insert or update on public.tickets
  for each row execute function public.tickets_before_write();

create function public.tickets_after_status()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.status = 'in_progress' and new.feature_id is not null then
    update public.project_features
    set stage = 'building'
    where id = new.feature_id and stage in ('idea', 'shaped', 'planned');
  end if;
  return null;
end;
$$;

create trigger tickets_after_status after insert or update of status, feature_id on public.tickets
  for each row execute function public.tickets_after_status();

-- ---------------------------------------------------------------------------
-- 4. Row level security
-- ---------------------------------------------------------------------------

alter table public.projects enable row level security;
alter table public.project_features enable row level security;
alter table public.project_tags enable row level security;
alter table public.tickets enable row level security;
alter table public.ticket_tags enable row level security;

create policy "Owners can read projects" on public.projects for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "Owners can create projects" on public.projects for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "Owners can update projects" on public.projects for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "Owners can delete projects" on public.projects for delete to authenticated
  using ((select auth.uid()) = owner_id);

create policy "Owners can read project features" on public.project_features for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "Owners can create project features" on public.project_features for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "Owners can update project features" on public.project_features for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "Owners can delete project features" on public.project_features for delete to authenticated
  using ((select auth.uid()) = owner_id);

create policy "Owners can read project tags" on public.project_tags for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "Owners can create project tags" on public.project_tags for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "Owners can update project tags" on public.project_tags for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "Owners can delete project tags" on public.project_tags for delete to authenticated
  using ((select auth.uid()) = owner_id);

create policy "Owners can read tickets" on public.tickets for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "Owners can create tickets" on public.tickets for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "Owners can update tickets" on public.tickets for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "Owners can delete tickets" on public.tickets for delete to authenticated
  using ((select auth.uid()) = owner_id);

create policy "Owners can read ticket tags" on public.ticket_tags for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "Owners can create ticket tags" on public.ticket_tags for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "Owners can delete ticket tags" on public.ticket_tags for delete to authenticated
  using ((select auth.uid()) = owner_id);

revoke all on
  public.projects, public.project_features, public.project_tags,
  public.tickets, public.ticket_tags
from anon;
grant select, insert, update, delete on
  public.projects, public.project_features, public.project_tags, public.tickets
to authenticated;
grant select, insert, delete on public.ticket_tags to authenticated;
