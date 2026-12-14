# Deploy watch and new-version notice

Approved in conversation 2026-12-15 ("Yes, build both").

## Why

1. A merged ticket says "Yhdistetty" once the push lands, but nobody tells the
   developer whether the hosting build (AWS Amplify) then deployed it.
2. A browser tab left open across a deploy keeps running the old app. The old
   app saved Superpörssi's settings without the repo list it did not know about,
   and nothing warned the developer.

## 1. Deploy watch

- New setting `deploy_watch` (per repo, and top-level for single-repo projects):
  the Amplify app id that deploys the repo's base branch. Empty = not watched.
  Must be letters and digits only.
- After a successful merge, for every pushed repo with `deploy_watch`, the
  runner records a watch `{ticket, repo label, app id, branch, full sha, since}`
  in `~/.tiistai-runner/deploys.json` (survives the runner restarting itself on
  a Tiistai merge) and posts "Seurataan julkaisua: …".
- The runner polls every 30 s: `aws amplify list-jobs --app-id … --branch-name …`
  and looks for the job whose `commitId` is the sha.
  - SUCCEED → runner message `Julkaistu: <repo> → <branch> (Amplify, N min)`.
  - FAILED / CANCELLED → `Julkaisu epäonnistui: <repo> … tila …` with a link to
    the Amplify console job.
  - No finished job after 60 min → `Julkaisu epäonnistui: … ei valmistunut tunnissa`.
  - An `aws` error is retried until the 60 min limit, then reported.
- The Claude page gets a section "Julkaisu epäonnistui": tickets whose latest
  deploy message (last 3 days) is a failure. The top-bar count includes them.
- No schema change: results are ticket messages from the runner.

Not covered (calls made): only Amplify; a failed job later fixed by a newer
successful deploy is not linked back to the ticket.

## 2. New-version notice

- At build, `NEXT_PUBLIC_APP_VERSION` = Amplify's `AWS_COMMIT_ID` ("dev" locally).
- `GET /api/version` answers the running server's version.
- Every open page checks it every 60 s and when the tab regains focus. When it
  differs from the page's own version, a bar under the top bar says a new
  version is out, with a reload button.
- Saving project settings from an outdated page is refused with that message.
- Saving project settings keeps runner keys this version does not know, so a
  future old tab cannot drop new settings again.
