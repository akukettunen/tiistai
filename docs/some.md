# Some — social media publishing

`/some` keeps finished social media material and the posting plan.

- **Materiaalit**: resources (a post = one image or an ordered carousel; a
  video). Each file is one size: Instagram 4:5 (1080×1350), TikTok 9:16
  (1080×1920) or video 9:16 MP4. Each file is labelled with what it is
  ("Kuva 2/4 · Instagram 4:5 · 1080×1350 · 190 kt").
- **Suunnitelma**: posts on dates, per platform. Tap a platform chip to mark
  it posted today; tap again to undo. Late, today and planned are coloured.
- **Tallenna** gives the original file (no recompression) through the phone's
  share sheet, or a plain download where sharing files is not supported.
  "Tallenna kaikki" saves a carousel in posting order.

Files live in the private `social-media` bucket under
`<owner>/<resource>/<name>-<sha256 prefix>.<ext>`: a changed file always gets a
new URL, so a phone never shows a stale cached copy.

## For Claude

Add or update resources from files on disk with a manifest (format in the
header of `scripts/social-sync.ts`):

    npm run social:sync -- ~/Desktop/some/epesis4/some-manifest.json --dry-run
    npm run social:sync -- ~/Desktop/some/epesis4/some-manifest.json

The ePesis manifest is generated from `make_galleria.py`'s `GROUPS` by
`~/Desktop/some/epesis4/scripts/some_manifest.py`.

Planning and posted marks go through the MCP server: `list_social`,
`update_social_resource`, `plan_social_post`, `update_social_post`,
`mark_social_posted`.

Database checks: `supabase/tests/social_publishing.sql` (rolls back).
