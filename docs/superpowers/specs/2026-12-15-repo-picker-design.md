# Folder picker for the project folder — design

## Intent

Setting up a project for Claude means typing its folder's full path on the Mac into "Kansio Macilla". The user wants to pick it by browsing the Mac's folders instead. The app runs in the cloud and a browser cannot give a page a folder's full path, so only the runner on the Mac can see the folders.

## Goals

- A "Valitse…" button next to "Kansio Macilla" (project settings → Claude) opens a folder browser. Choosing a folder fills in the field.
- Browsing is asked live from the runner (the user's choice). The user can click through folders freely; the user changed this from a repo list.

## Non-goals

- Showing files or file contents. Only folders are listed.
- Browsing outside the home folder.

## Anti-goals

- The cloud app learns nothing beyond folder names under the home folder and which of them are git repos (and on what branch).
- The picker never blocks typing a path by hand.
- A click that waits several seconds every time.

## Approaches

- **A. A saved repo list:** rejected; the user wants free browsing.
- **B. A repo list asked live:** the user chose this first, then changed to free browsing.
- **C. A folder browser asked live (chosen):** every folder opened is a query to the runner.
  - Without help, each click would wait for the runner's next check.
  - So the runner checks for queries every second.
  - Each answer also carries the subfolders of every listed folder (two levels), so a click into a folder shows at once while the next level loads.

## Design

- **Table `runner_queries`** (new migration):
  - Columns:
    - `id`, `owner_id` (default `auth.uid()`)
    - `kind` (`'list_dir'` only), `path text` (empty means the home folder)
    - `result jsonb` (null until answered), `error text`
    - `created_at`, `answered_at`
  - RLS: the owner inserts and selects their own rows. Only the runner, using the secret key, updates and deletes rows.
- **Answer:**
  - `{ path, parent | null, folders: [{ name, path, is_repo, branch, folders: [{ name, path, is_repo, branch }] }] }`
  - Folders are sorted by name. Hidden folders are left out, `.git` included.
  - `is_repo` means the folder contains `.git`. `branch` is read from `.git/HEAD`, without running git.
  - `parent` is null at the home folder.
- **Runner rules:**
  - It resolves the path (symlinks included) and refuses anything outside the home folder, using its error "Kansio ei ole kotikansiossa".
  - It also refuses a path that is missing or not a folder.
  - It lists at most 500 folders per level and spends at most 2 s per answer.
  - It skips `Library`, `node_modules`, `.Trash` and its own `~/.tiistai-runner`.
  - It checks for queries every second, separately from the 3-second job tick. It answers only queries less than a minute old.
  - It deletes query rows older than one hour.
- **App:**
  - "Valitse…" opens a panel at the field's current folder, or at the home folder.
  - The panel has a path breadcrumb with clickable segments and an "Ylös" (up) button.
  - The folder list marks repos with their branch.
  - A "Valitse tämä kansio" button fills the field with the current folder and closes the panel.
  - Clicking a folder shows its prefetched subfolders at once and asks for the next level in the background.
  - While waiting it shows "Haetaan…". If there is no answer in 10 s it shows "Ajuri ei vastaa — kirjoita polku käsin."
  - The app reads a query's answer every 500 ms until it arrives.

## Left to the builder

The component layout, how to show the `~` path, and caching answers already fetched within one opening of the panel.
