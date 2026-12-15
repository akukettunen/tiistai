-- Ticket dependencies and per-app preview ports. Rolled back: leaves nothing behind.
begin;

create temp table _t on commit drop as
  with o as (select id from auth.users order by created_at limit 1),
  p as (insert into public.projects (owner_id, name, key) select id, 'Test', 'ZZG' from o returning id, owner_id),
  t as (
    insert into public.tickets (owner_id, project_id, title)
    select owner_id, id, x from p, unnest(array['a', 'b', 'c']) x
    returning id, owner_id, title
  )
  select id, owner_id, title from t;
grant select on _t to authenticated;
select set_config('request.jwt.claims',
  json_build_object('role', 'authenticated', 'sub', (select owner_id from _t limit 1))::text, true);
set local role authenticated;

do $$
declare
  a uuid := (select id from _t where title = 'a');
  b uuid := (select id from _t where title = 'b');
  c uuid := (select id from _t where title = 'c');
  failed boolean;
begin
  -- the app adds and reads its own dependencies: a waits for b, b waits for c
  insert into public.ticket_dependencies (ticket_id, depends_on) values (a, b), (b, c);
  if (select count(*) from public.ticket_dependencies where ticket_id in (a, b)) <> 2 then
    raise exception 'dependencies should be readable by their owner';
  end if;

  -- no cycles: c waiting for a would make a wait for itself
  failed := false;
  begin insert into public.ticket_dependencies (ticket_id, depends_on) values (c, a); exception when others then failed := true; end;
  if not failed then raise exception 'a cycle should be refused'; end if;

  -- not on itself
  failed := false;
  begin insert into public.ticket_dependencies (ticket_id, depends_on) values (a, a); exception when others then failed := true; end;
  if not failed then raise exception 'a self-dependency should be refused'; end if;

  -- removed by its owner
  delete from public.ticket_dependencies where ticket_id = a and depends_on = b;
  if exists (select 1 from public.ticket_dependencies where ticket_id = a) then
    raise exception 'owner should be able to remove a dependency';
  end if;

  -- preview ports are the runner's: the app cannot write them
  failed := false;
  begin update public.tickets set preview_ports = '{"web": 3100}' where id = a; exception when others then failed := true; end;
  if not failed then raise exception 'preview_ports should not be writable by the app'; end if;
end $$;

rollback;
