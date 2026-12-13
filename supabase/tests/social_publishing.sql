-- Assertions for the Some (social publishing) tables. Runs as the signed-in
-- app role inside a transaction that is rolled back, so it leaves nothing
-- behind and also exercises RLS and grants. Any failed check raises.
begin;

do $$
declare
  owner uuid := (select id from auth.users order by created_at limit 1);
  other uuid := gen_random_uuid();
  r uuid; f uuid; ig uuid; tt uuid; p uuid;
  n integer; stamp timestamptz; failed boolean;
begin
  if owner is null then raise exception 'no auth user to own test rows'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', owner, 'role', 'authenticated')::text, true);
  set local role authenticated;

  insert into public.social_resources (owner_id, slug, title, note, kind)
  values (owner, 'zz-test-carousel', 'Testi', 'Karuselli', 'post') returning id into r;

  -- slugs are unique per owner and lowercase only
  failed := false;
  begin
    insert into public.social_resources (owner_id, slug, title, kind) values (owner, 'zz-test-carousel', 'Toinen', 'post');
  exception when unique_violation then failed := true;
  end;
  if not failed then raise exception 'duplicate slug should be refused'; end if;

  failed := false;
  begin
    insert into public.social_resources (owner_id, slug, title, kind) values (owner, 'Iso Kirjain', 'X', 'post');
  exception when check_violation then failed := true;
  end;
  if not failed then raise exception 'bad slug should be refused'; end if;

  -- one file per slide and size
  insert into public.social_resource_files (owner_id, resource_id, slide, variant, storage_path, file_name, content_type, size_bytes, sha256)
  values (owner, r, 0, 'instagram', owner || '/' || r || '/a-1.png', 'a.png', 'image/png', 10, repeat('a', 64)) returning id into f;
  failed := false;
  begin
    insert into public.social_resource_files (owner_id, resource_id, slide, variant, storage_path, file_name, content_type, size_bytes, sha256)
    values (owner, r, 0, 'instagram', owner || '/' || r || '/a-2.png', 'a.png', 'image/png', 10, repeat('b', 64));
  exception when unique_violation then failed := true;
  end;
  if not failed then raise exception 'second file in the same slot should be refused'; end if;

  -- touching a file marks the resource updated
  select updated_at into stamp from public.social_resources where id = r;
  perform pg_sleep(0.01);
  update public.social_resource_files set size_bytes = 11 where id = f;
  if (select updated_at from public.social_resources where id = r) <= stamp then
    raise exception 'file change should touch the resource';
  end if;

  -- a file cannot hang off someone else's resource (composite key)
  failed := false;
  begin
    insert into public.social_resource_files (owner_id, resource_id, slide, variant, storage_path, file_name, content_type, size_bytes, sha256)
    values (other, r, 1, 'instagram', 'x/y.png', 'y.png', 'image/png', 1, repeat('c', 64));
  exception when others then failed := true;
  end;
  if not failed then raise exception 'foreign owner file should be refused'; end if;

  insert into public.social_platforms (owner_id, name, variant) values (owner, 'ZZ Instagram', 'instagram') returning id into ig;
  insert into public.social_platforms (owner_id, name, variant) values (owner, 'ZZ TikTok', 'tiktok') returning id into tt;

  insert into public.social_posts (owner_id, resource_id, planned_on, caption) values (owner, r, current_date, 'Teksti') returning id into p;
  insert into public.social_post_targets (owner_id, post_id, platform_id) values (owner, p, ig), (owner, p, tt);

  -- one mark per post and platform
  failed := false;
  begin
    insert into public.social_post_targets (owner_id, post_id, platform_id) values (owner, p, ig);
  exception when unique_violation then failed := true;
  end;
  if not failed then raise exception 'duplicate platform on a post should be refused'; end if;

  update public.social_post_targets set posted_on = current_date where post_id = p and platform_id = ig;
  select count(*) into n from public.social_post_targets where post_id = p and posted_on is not null;
  if n <> 1 then raise exception 'expected one posted target, got %', n; end if;

  -- deleting a platform drops its marks; deleting the resource drops posts and files
  delete from public.social_platforms where id = tt;
  select count(*) into n from public.social_post_targets where post_id = p;
  if n <> 1 then raise exception 'platform delete should cascade to targets, % left', n; end if;

  delete from public.social_resources where id = r;
  select count(*) into n from public.social_posts where id = p;
  if n <> 0 then raise exception 'resource delete should cascade to posts'; end if;
  select count(*) into n from public.social_resource_files where resource_id = r;
  if n <> 0 then raise exception 'resource delete should cascade to files'; end if;

  -- another user sees none of it
  perform set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  select count(*) into n from public.social_platforms where owner_id = owner;
  if n <> 0 then raise exception 'other user should not read platforms'; end if;

  raise notice 'social_publishing: all checks passed';
end;
$$;

rollback;
