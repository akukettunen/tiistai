-- projects takes updates only on listed columns (see lock_project_ticket_counter),
-- so the notes page needs its own grant.
grant update (notes) on public.projects to authenticated;
