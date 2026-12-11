-- Screenshots and other images dropped into a ticket's description. The
-- bucket is private: an image is read through a short-lived signed URL, and
-- each user can only touch files in the folder named after their own user id
-- (path: <owner id>/<random id>.<ext>). The description stores the path.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'ticket-images',
  'ticket-images',
  false,
  10485760,
  array['image/png', 'image/jpeg', 'image/webp', 'image/gif']
);

create policy "Owners can read their ticket images" on storage.objects for select to authenticated
  using (bucket_id = 'ticket-images' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Owners can add ticket images" on storage.objects for insert to authenticated
  with check (bucket_id = 'ticket-images' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Owners can delete their ticket images" on storage.objects for delete to authenticated
  using (bucket_id = 'ticket-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
