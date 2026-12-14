# Multi-repo projects — design

## Intent

Superpörssi is one product made of six git repos side by side in one folder (`~/Desktop/superporssi`): admin, app, backend, landing, pricing and web-app. One change, like removing the ads from the player cards, can touch the backend and the web app together.

The user wants it to stay **one project**:
- one ticket, one review and one merge, even when several repos change;
- no splitting into projects per repo.

## Goals

- **The folder:** the project's "Kansio Macilla" may be a folder of repos.
  - The project lists its repos, each with a deploy branch and a switch for whether Claude may change it.
  - Picking such a folder in the folder picker fills the list in.
  - The deploy branch defaults to the repo's checked-out branch.
  - The switch defaults to on, except for a repo without an `origin` remote (Superpörssi's `app`), which can't be pushed.
- **The run:** Claude gets a branch and a working copy of every enabled repo, side by side in one folder, and works there as the developer would.
- **The report:**
  - which repos changed;
  - checks per repo, labelled with the repo;
  - migrations from the repos that have a migrations folder.
- **The merge is all or nothing:**
  1. Every changed repo is rebased on its deploy branch, installed and checked first.
  2. Only if all pass are the repos pushed: repos with a migrations folder first, then the rest in list order.
  3. Any conflict or failed check stops the merge before anything is pushed.
- **Reject:** removes the branches and working copies in every repo.
- **Single-repo projects** (an empty repo list) behave exactly as before.
- **A folder that is not a repo and has no repo list:** fails with "Kansio ei ole git-repo. Valitse projektin asetuksista repon kansio, tai kansio jossa repot ovat.", not a raw git error.

## Non-goals and calls made

- **One preview per ticket:** from the first enabled repo that has a preview command.
  - The ticket has a single preview port, and a preview per repo would need a schema change.
  - Cost if wrong: admin and web-app can't be previewed side by side; that can come later.
- **Unpushable repos:** a repo without a remote can't be enabled (no local-only merges for now).
- **A push that fails mid-merge:** when the deploy branch moved meanwhile, repos already pushed stay pushed. The rest are retried (rebase, checks, push) up to three times, as now. Then the ticket asks, saying which repos are already pushed.

## Approaches

- **A. Repo list in the project settings, one working folder per ticket (chosen).** Claude sees the whole system, and the runner knows each repo's branch and checks.
- **B. Claude picks the repos it needs at run time.** Fewer working copies, but Claude can't explore code it didn't pick, and the runner learns the scope only after the run.
- **C. A project per repo, with linked tickets.** Rejected by the user.

## Design

- **Settings:** `RunnerSettings.repos: RepoSettings[]`, where
  `RepoSettings = { name, enabled, base_branch, install_command, check_commands, preview_command, preview_path, migrations_folder, migration_apply_command, secrets_file, secret_vars }`.
  - `name` is the repo's folder name inside `local_folder`.
  - In a single-repo project the same fields sit at the top level, as now.
  - A pure `repoUnits(settings)` turns either shape into a list of units, one per enabled repo, each with its folder and settings. Single-repo gives one unit with an empty name.
- **Working folder:** `~/.tiistai-runner/worktrees/<PROJECT>/<TICKET>` is the ticket's folder.
  - In a single-repo project it is the worktree itself, as now.
  - In a multi-repo project each repo's worktree is `<TICKET>/<name>`, and Claude runs in `<TICKET>`. The guard hook already confines Claude to that folder.
  - All repos use the same branch name.
- **Folder listing:** each entry also says whether the repo has an `origin` remote (`remote: boolean`).
- **Migrations:** applied files are recorded as `<name>/<file>` in a multi-repo project.
- **Report:** `ClaudeCheck.repo?` and `ClaudeReport.changed_repos?: { name, base_branch }[]`. Both are optional, so old reports still render.
- **Merge button:** reads "Valmis → main" in a single-repo project. In a multi-repo project it reads "Valmis → julkaisu", and the report lists the repos with their target branches.
