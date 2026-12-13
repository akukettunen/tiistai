-- Some: a publishing desk for social media posts.
--
-- social_resources       finished media: a post (one image or an ordered
--                        carousel) or a video, with a title and a note that
--                        says exactly what it shows.
-- social_resource_files  the files of a resource. A carousel slide has one
--                        file per size (Instagram 4:5, TikTok 9:16); a video
--                        has one MP4. slide orders the carousel.
-- social_platforms       where things are posted (Instagram-syöte, Reels,
--                        TikTok, and whatever the user adds).
-- social_posts           a resource planned for a date, with a caption.
-- social_post_targets    one row per platform a post goes to; posted_on is
--                        set when it is out there.
--
-- Files live in the private 'social-media' bucket under
-- <owner id>/<resource id>/<sha256 prefix>-<name>.<ext>. A changed file gets
-- a new path, so a phone can never show a stale cached copy.

create table public.social_resources (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  -- Stable handle for scripts and Claude (e.g. 'korkein-syotto-4').
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  title text not null check (char_length(title) between 1 and 200),
  note text not null default '' check (char_length(note) <= 2000),
  kind text not null check (kind in ('post', 'video')),
  position integer not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  unique (owner_id, slug)
);

create table public.social_resource_files (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  resource_id uuid not null,
  slide integer not null default 0 check (slide >= 0),
  variant text not null check (variant in ('instagram', 'tiktok', 'video')),
  storage_path text not null,
  file_name text not null check (char_length(file_name) between 1 and 200),
  content_type text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  width integer,
  height integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (resource_id, slide, variant),
  unique (storage_path),
  foreign key (resource_id, owner_id)
    references public.social_resources(id, owner_id) on delete cascade
);

create table public.social_platforms (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  -- Which file size suits it; null means any.
  variant text check (variant in ('instagram', 'tiktok', 'video')),
  position integer not null default 0,
  created_at timestamptz not null default now(),
  unique (id, owner_id)
);

create unique index social_platforms_owner_name_key
  on public.social_platforms(owner_id, lower(name));

create table public.social_posts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  resource_id uuid not null,
  -- null = not scheduled yet.
  planned_on date,
  caption text not null default '' check (char_length(caption) <= 5000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  foreign key (resource_id, owner_id)
    references public.social_resources(id, owner_id) on delete cascade
);

create table public.social_post_targets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  post_id uuid not null,
  platform_id uuid not null,
  posted_on date,
  url text not null default '' check (char_length(url) <= 500),
  created_at timestamptz not null default now(),
  unique (post_id, platform_id),
  foreign key (post_id, owner_id)
    references public.social_posts(id, owner_id) on delete cascade,
  foreign key (platform_id, owner_id)
    references public.social_platforms(id, owner_id) on delete cascade
);

create index social_resource_files_resource_idx on public.social_resource_files(resource_id, owner_id);
create index social_posts_resource_idx on public.social_posts(resource_id, owner_id);
create index social_posts_owner_date_idx on public.social_posts(owner_id, planned_on);
create index social_post_targets_post_idx on public.social_post_targets(post_id, owner_id);
create index social_post_targets_platform_idx on public.social_post_targets(platform_id, owner_id);

create function public.social_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger social_resources_touch before update on public.social_resources
  for each row execute function public.social_touch_updated_at();
create trigger social_resource_files_touch before update on public.social_resource_files
  for each row execute function public.social_touch_updated_at();
create trigger social_posts_touch before update on public.social_posts
  for each row execute function public.social_touch_updated_at();

-- A file's row changes resource → the resource counts as updated too.
create function public.social_files_touch_resource()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.social_resources set updated_at = now()
  where id = coalesce(new.resource_id, old.resource_id);
  return null;
end;
$$;

create trigger social_resource_files_touch_resource
  after insert or update or delete on public.social_resource_files
  for each row execute function public.social_files_touch_resource();

alter table public.social_resources enable row level security;
alter table public.social_resource_files enable row level security;
alter table public.social_platforms enable row level security;
alter table public.social_posts enable row level security;
alter table public.social_post_targets enable row level security;

do $$
declare t text;
begin
  foreach t in array array['social_resources', 'social_resource_files', 'social_platforms', 'social_posts', 'social_post_targets']
  loop
    execute format('create policy "Owners can read %1$s" on public.%1$I for select to authenticated using ((select auth.uid()) = owner_id)', t);
    execute format('create policy "Owners can create %1$s" on public.%1$I for insert to authenticated with check ((select auth.uid()) = owner_id)', t);
    execute format('create policy "Owners can update %1$s" on public.%1$I for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id)', t);
    execute format('create policy "Owners can delete %1$s" on public.%1$I for delete to authenticated using ((select auth.uid()) = owner_id)', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end;
$$;

-- Storage: private bucket, one folder per owner. Files are never
-- overwritten (a new version gets a new path), so there is no update policy.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'social-media',
  'social-media',
  false,
  52428800,
  array['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'video/quicktime']
);

create policy "Owners can read their social media" on storage.objects for select to authenticated
  using (bucket_id = 'social-media' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Owners can add social media" on storage.objects for insert to authenticated
  with check (bucket_id = 'social-media' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Owners can delete their social media" on storage.objects for delete to authenticated
  using (bucket_id = 'social-media' and (storage.foldername(name))[1] = (select auth.uid())::text);
