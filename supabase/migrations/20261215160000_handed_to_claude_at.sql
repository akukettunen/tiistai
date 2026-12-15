-- "Siirrä Claudelle" opens the ticket in a Claude Code conversation on the Mac.
-- When it was handed over shows as a "Claudella" badge; it is forgotten once the
-- ticket is done or cancelled (by the app, or by Claude through the MCP tools).

alter table public.tickets add column handed_to_claude_at timestamptz;

create function public.tickets_forget_claude_handoff()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.status in ('done', 'cancelled') then
    new.handed_to_claude_at := null;
  end if;
  return new;
end;
$$;

create trigger tickets_forget_claude_handoff before insert or update on public.tickets
  for each row execute function public.tickets_forget_claude_handoff();
