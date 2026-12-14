-- Claude ticket runner: hand a ticket to Claude, a runner on the Mac builds
-- it on its own branch and reports back. See
-- docs/superpowers/specs/2026-12-14-claude-ticket-runner-design.md.
--
-- The app never writes claude_* columns itself: it calls request_claude(),
-- which checks the transition (the same table as allowedRequests() in
-- src/lib/claude.ts). The runner writes them with the secret key.

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------

alter table public.projects
  add column runner jsonb not null default '{}'::jsonb;

grant update (runner) on public.projects to authenticated;

alter table public.tickets
  add column claude_state text
    check (claude_state in ('queued', 'running', 'needs_input', 'review', 'merging', 'merged', 'failed', 'cancelled')),
  add column claude_input_kind text
    check (claude_input_kind in ('question', 'migration', 'merge_conflict', 'checks_failed')),
  add column claude_request text
    check (claude_request in ('run', 'cancel', 'apply_migration', 'merge', 'reject', 'preview')),
  add column claude_requested_at timestamptz,
  add column claude_model text,
  add column claude_cost_cap numeric(8, 2) check (claude_cost_cap > 0),
  add column claude_session_id text,
  add column claude_paused_until timestamptz,
  add column claude_error text not null default '',
  add column claude_heartbeat_at timestamptz,
  add column preview_port integer,
  add column preview_requested_at timestamptz;

create index tickets_claude_request_idx on public.tickets(claude_requested_at)
  where claude_request is not null;
create index tickets_claude_state_idx on public.tickets(owner_id, claude_state)
  where claude_state is not null;

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------

create table public.ticket_runs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  ticket_id uuid not null,
  kind text not null check (kind in ('build', 'followup', 'merge')),
  model text not null default '',
  session_id text,
  state text not null default 'running' check (state in ('running', 'succeeded', 'failed', 'cancelled')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cache_read_tokens integer not null default 0,
  cache_write_tokens integer not null default 0,
  cost_usd numeric(10, 4) not null default 0,
  error text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (ticket_id, owner_id) references public.tickets(id, owner_id) on delete cascade
);

create table public.ticket_messages (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  ticket_id uuid not null,
  author text not null check (author in ('developer', 'claude', 'runner')),
  body text not null default '',
  report jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (ticket_id, owner_id) references public.tickets(id, owner_id) on delete cascade
);

create index ticket_runs_owner_idx on public.ticket_runs(owner_id);
create index ticket_runs_ticket_owner_idx on public.ticket_runs(ticket_id, owner_id);
create index ticket_messages_owner_idx on public.ticket_messages(owner_id);
create index ticket_messages_ticket_owner_idx on public.ticket_messages(ticket_id, owner_id, created_at);

create trigger ticket_runs_touch before update on public.ticket_runs
  for each row execute function public.projects_touch_updated_at();
create trigger ticket_messages_touch before update on public.ticket_messages
  for each row execute function public.projects_touch_updated_at();

-- ---------------------------------------------------------------------------
-- 3. Triggers on tickets
-- ---------------------------------------------------------------------------

-- Guards the claude_* columns against direct writes from the app and keeps
-- status in step with claude_state. Named to sort before tickets_before_write,
-- so completed_at follows the status set here.
create function public.tickets_before_claude()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if coalesce((select auth.jwt()) ->> 'role', '') = 'authenticated'
     and coalesce(current_setting('tiistai.claude_rpc', true), '') <> 'on'
     and (
       tg_op = 'INSERT' and (new.claude_state is not null or new.claude_request is not null)
       or tg_op = 'UPDATE' and (
         new.claude_state is distinct from old.claude_state
         or new.claude_input_kind is distinct from old.claude_input_kind
         or new.claude_request is distinct from old.claude_request
         or new.claude_model is distinct from old.claude_model
         or new.claude_cost_cap is distinct from old.claude_cost_cap
         or new.claude_session_id is distinct from old.claude_session_id
         or new.claude_paused_until is distinct from old.claude_paused_until
         or new.claude_error is distinct from old.claude_error
         or new.preview_port is distinct from old.preview_port
         or new.preview_requested_at is distinct from old.preview_requested_at
       )
     ) then
    raise exception 'Clauden kenttiä muutetaan vain request_claude()-funktiolla';
  end if;

  if tg_op = 'UPDATE' and new.claude_state is distinct from old.claude_state then
    new.status := case new.claude_state
      when 'queued' then 'in_progress'
      when 'running' then 'in_progress'
      when 'needs_input' then 'in_review'
      when 'review' then 'in_review'
      when 'merging' then 'in_review'
      when 'failed' then 'in_review'
      when 'merged' then 'done'
      else new.status
    end;
  end if;

  return new;
end;
$$;

create trigger tickets_before_claude before insert or update on public.tickets
  for each row execute function public.tickets_before_claude();

-- ---------------------------------------------------------------------------
-- 4. request_claude: every request from the app goes through here
-- ---------------------------------------------------------------------------

create function public.request_claude(
  p_ticket uuid,
  p_kind text,
  p_body text default null,
  p_model text default null,
  p_cost_cap numeric default null
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  t public.tickets%rowtype;
  settings jsonb;
  spent numeric;
  cap numeric;
  model text;
begin
  select * into t from public.tickets where id = p_ticket for update;
  if not found then
    raise exception 'Tikettiä ei löydy';
  end if;

  if p_kind <> 'cancel' and t.claude_request is not null then
    raise exception 'Edellinen pyyntö on vielä kesken';
  end if;

  perform set_config('tiistai.claude_rpc', 'on', true);

  if p_kind = 'run' then
    if not (t.claude_state is null or t.claude_state in ('cancelled', 'failed', 'review', 'needs_input')) then
      raise exception 'Pyyntö ei käy tässä tilassa';
    end if;

    select runner into settings from public.projects where id = t.project_id;
    if coalesce(settings ->> 'local_folder', '') = '' then
      raise exception 'Projektilla ei ole kansiota Macilla';
    end if;

    model := coalesce(p_model, t.claude_model, settings ->> 'default_model', 'claude-sonnet-5-5');
    if model not in ('claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5') then
      raise exception 'Tuntematon malli: %', model;
    end if;

    cap := coalesce(p_cost_cap, t.claude_cost_cap,
                    nullif(settings ->> 'default_cost_cap', '')::numeric, 10);
    select coalesce(sum(cost_usd), 0) into spent from public.ticket_runs where ticket_id = t.id;
    if spent >= cap then
      raise exception 'Kustannusraja ($%) on täynnä, nosta rajaa', cap;
    end if;

    if p_body is not null and btrim(p_body) <> '' then
      insert into public.ticket_messages (owner_id, ticket_id, author, body)
      values (t.owner_id, t.id, 'developer', btrim(p_body));
    end if;

    update public.tickets
    set claude_state = 'queued', claude_request = 'run', claude_requested_at = now(),
        claude_input_kind = null, claude_error = '', claude_model = model, claude_cost_cap = cap
    where id = t.id;

  elsif p_kind = 'cancel' then
    if t.claude_state = 'queued' then
      update public.tickets
      set claude_state = 'cancelled', claude_request = null, claude_requested_at = null, claude_paused_until = null
      where id = t.id;
    elsif t.claude_state = 'running' then
      update public.tickets
      set claude_request = 'cancel', claude_requested_at = now()
      where id = t.id;
    else
      raise exception 'Pyyntö ei käy tässä tilassa';
    end if;

  elsif p_kind = 'apply_migration' then
    if not (t.claude_state = 'needs_input' and t.claude_input_kind = 'migration') then
      raise exception 'Pyyntö ei käy tässä tilassa';
    end if;
    update public.tickets
    set claude_state = 'queued', claude_request = 'apply_migration', claude_requested_at = now()
    where id = t.id;

  elsif p_kind = 'merge' then
    if t.claude_state is distinct from 'review' then
      raise exception 'Pyyntö ei käy tässä tilassa';
    end if;
    update public.tickets
    set claude_state = 'merging', claude_request = 'merge', claude_requested_at = now()
    where id = t.id;

  elsif p_kind = 'reject' then
    if not (t.claude_state in ('review', 'needs_input', 'failed')) then
      raise exception 'Pyyntö ei käy tässä tilassa';
    end if;
    update public.tickets
    set claude_request = 'reject', claude_requested_at = now()
    where id = t.id;

  elsif p_kind = 'preview' then
    if t.claude_state is distinct from 'review' then
      raise exception 'Pyyntö ei käy tässä tilassa';
    end if;
    update public.tickets
    set claude_request = 'preview', claude_requested_at = now(), preview_requested_at = now()
    where id = t.id;

  else
    raise exception 'Tuntematon pyyntö: %', p_kind;
  end if;
end;
$$;

revoke all on function public.request_claude(uuid, text, text, text, numeric) from public, anon;
grant execute on function public.request_claude(uuid, text, text, text, numeric) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Row level security
-- ---------------------------------------------------------------------------

alter table public.ticket_runs enable row level security;
alter table public.ticket_messages enable row level security;

create policy "Owners can read ticket runs" on public.ticket_runs for select to authenticated
  using ((select auth.uid()) = owner_id);

create policy "Owners can read ticket messages" on public.ticket_messages for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "Owners can write their own ticket messages" on public.ticket_messages for insert to authenticated
  with check ((select auth.uid()) = owner_id and author = 'developer');

revoke all on public.ticket_runs, public.ticket_messages from anon;
grant select on public.ticket_runs to authenticated;
grant select, insert on public.ticket_messages to authenticated;
