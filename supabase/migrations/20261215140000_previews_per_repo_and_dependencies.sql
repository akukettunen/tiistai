-- 1. A preview per app: repo name → port, written only by the runner.
-- 2. Ticket dependencies: a ticket waits for the tickets it depends on.
-- See docs/superpowers/specs/2026-12-15-per-app-previews-and-dependencies-design.md.

alter table public.tickets
  add column preview_ports jsonb not null default '{}'::jsonb;

create or replace function public.tickets_before_claude()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if coalesce((select auth.jwt()) ->> 'role', '') = 'authenticated'
     and coalesce(current_setting('tiistai.claude_rpc', true), '') <> 'on'
     and (
       tg_op = 'INSERT' and (
         new.claude_state is not null or new.claude_request is not null or new.status_before_claude is not null
         or new.preview_ports <> '{}'::jsonb
       )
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
         or new.preview_ports is distinct from old.preview_ports
         or new.preview_requested_at is distinct from old.preview_requested_at
         or new.status_before_claude is distinct from old.status_before_claude
       )
     ) then
    raise exception 'Clauden kenttiä muutetaan vain request_claude()-funktiolla';
  end if;

  if tg_op = 'UPDATE' and new.claude_state is distinct from old.claude_state then
    -- Handed to Claude: remember where the ticket was.
    if new.claude_state = 'queued' and (old.claude_state is null or old.claude_state in ('cancelled', 'merged')) then
      new.status_before_claude := old.status;
    end if;

    new.status := case new.claude_state
      when 'queued' then 'in_progress'
      when 'running' then 'in_progress'
      when 'needs_input' then 'in_review'
      when 'review' then 'in_review'
      when 'merging' then 'in_review'
      when 'failed' then 'in_review'
      when 'merged' then 'done'
      when 'cancelled' then coalesce(old.status_before_claude, new.status)
      else new.status
    end;

    if new.claude_state in ('cancelled', 'merged') then
      new.status_before_claude := null;
    end if;
  end if;

  return new;
end;
$$;

create table public.ticket_dependencies (
  ticket_id uuid not null references public.tickets (id) on delete cascade,
  depends_on uuid not null references public.tickets (id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (ticket_id, depends_on),
  check (ticket_id <> depends_on)
);

create index ticket_dependencies_depends_on_idx on public.ticket_dependencies (depends_on);
create index ticket_dependencies_owner_idx on public.ticket_dependencies (owner_id);

alter table public.ticket_dependencies enable row level security;

create policy "owner reads dependencies" on public.ticket_dependencies
  for select to authenticated using (owner_id = (select auth.uid()));
create policy "owner adds dependencies" on public.ticket_dependencies
  for insert to authenticated with check (owner_id = (select auth.uid()));
create policy "owner removes dependencies" on public.ticket_dependencies
  for delete to authenticated using (owner_id = (select auth.uid()));

grant select, insert, delete on public.ticket_dependencies to authenticated;

-- Both tickets belong to the dependency's owner, and no ticket ends up waiting on itself.
create function public.ticket_dependencies_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.tickets t
      where t.id in (new.ticket_id, new.depends_on) and t.owner_id = new.owner_id) <> 2 then
    raise exception 'Riippuvuus vain omien tikettien välille';
  end if;
  if exists (
    with recursive up(id) as (
      select d.depends_on from public.ticket_dependencies d where d.ticket_id = new.depends_on
      union
      select d.depends_on from public.ticket_dependencies d join up on d.ticket_id = up.id
    )
    select 1 from up where id = new.ticket_id
  ) then
    raise exception 'Riippuvuus tekisi kehän: tiketti odottaisi itseään';
  end if;
  return new;
end;
$$;

revoke execute on function public.ticket_dependencies_check() from public, anon, authenticated;

create trigger ticket_dependencies_check
  before insert or update on public.ticket_dependencies
  for each row execute function public.ticket_dependencies_check();
