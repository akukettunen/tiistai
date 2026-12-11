-- A project can have a logo: a small PNG or WebP data URL, resized to 128 px
-- square in the browser before saving (see isValidLogo in src/lib/projects.ts).
-- Stored inline so it needs no storage bucket and is covered by the row's RLS.

alter table public.projects
  add column logo text
  constraint projects_logo_is_small_image check (
    logo is null
    or (char_length(logo) <= 200000 and logo ~ '^data:image/(png|webp);base64,')
  );

-- projects has column-level grants (the ticket counter is not app-writable).
grant insert (logo), update (logo) on public.projects to authenticated;
