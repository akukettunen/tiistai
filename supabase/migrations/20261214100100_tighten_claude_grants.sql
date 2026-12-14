-- New tables in public get every privilege for authenticated by default.
-- Runs are written only by the runner (secret key); messages only inserted by
-- the developer. Take back the rest.
revoke all on public.ticket_runs, public.ticket_messages from authenticated;
grant select on public.ticket_runs to authenticated;
grant select, insert on public.ticket_messages to authenticated;
