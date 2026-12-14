# Repo picker for the project folder — design

## Intent

Setting up a project for Claude means typing its folder's full path on the Mac into "Kansio Macilla". The user wants to pick it instead. The app runs in the cloud and a browser cannot give a page a folder's full path, so only the runner on the Mac can see the folders.

## Goals

- A "Valitse…" button next to "Kansio Macilla" (project settings → Claude) lists the git repos on the Mac. One click fills in the field.
- The list is asked live from the runner each time the picker opens (the user's choice, B).

## Non-goals

- Free folder browsing (the user said a repo list is enough).
- Showing any file contents.

## Anti-goals

- The cloud app learns nothing about the Mac beyond the repo folders' names, paths and branches.
- The picker never blocks typing a path by hand.

## Approaches

- **A. A saved list:** the runner scans on start and saves the list. It shows instantly and works offline, but can be stale.
- **B. Asked live (chosen):** each open asks the runner and waits. It is always current, and shows nothing when the runner is off.

## Design

- **Table `runner_queries`** (new migration):
  - Columns: `id`, `owner_id` (default `auth.uid()`), `kind` (`'list_repos'` only), `result jsonb` (null until answered), `error text`, `created_at`, `answered_at`.
  - RLS: the owner can insert and select their own rows. Only the runner, using the secret key, updates rows.
- **App:**
  - "Valitse…" inserts a query, then reads it every second until it is answered, for at most 10 s.
  - While waiting, it shows "Etsitään…". On timeout it shows "Ajuri ei vastaa — kirjoita polku käsin."
  - The answer is a list with each repo's name, its path (with `~` shortened for display, the full path stored) and its branch. A filter box sits on top. Clicking a row fills the field and closes the list.
- **Runner:**
  - On each tick (every 3 s) it picks up its owner's unanswered queries from the last minute.
  - It scans the home folder for directories containing `.git`, up to 4 levels deep. It skips hidden folders, `Library`, `node_modules`, `.Trash` and the runner's own `~/.tiistai-runner`, and stops descending at a repo.
  - It reads the branch from `.git/HEAD` without running git.
  - It caps the scan at 5 s and 500 repos and writes `result` (or `error`).
  - It deletes query rows older than one hour.
  - Picking up a query doesn't count against the run limit.

## Left to the builder

The exact component layout, and sorting the list (by name).
