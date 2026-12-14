-- When Claude's work on a ticket is rejected or cancelled, the ticket goes back
-- to the status it had before it was handed to Claude (not left "in_review").
-- The status is remembered when the ticket is handed over (state → queued from
-- nothing, cancelled or merged) and forgotten once Claude is done with it.

alter table public.tickets
  add column status_before_claude text
    check (status_before_claude in ('triage', 'backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled'));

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
