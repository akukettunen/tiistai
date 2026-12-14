# Claude ticket runner

Runs on your Mac. Tickets marked **Valmis Claudelle** in Tiistai are built by
the `claude` CLI on your Claude subscription (never an API key), each on its own
branch in `~/.tiistai-runner/worktrees/<PROJECT>/<TICKET>`. Results come back
to the ticket: summary, problems, screenshots, check results, a preview link.
**Valmis → main** rebases, reruns the checks and pushes to main (Amplify deploys).

## Install

```bash
scripts/claude-runner/install.sh
```

What it does:
- writes `~/.tiistai-runner/config.env` (mode 600) from this repo's `.env.local`;
- checks out the runner into `~/.tiistai-runner/self` (from `origin/main`, or the ref you pass);
- checks that `claude` answers on your subscription;
- installs the login agent `com.tiistai.claude-runner` and starts it.

If Claude's login has expired, run `claude setup-token` and add the printed
token to `config.env` as `CLAUDE_CODE_OAUTH_TOKEN=…`, then run the installer again.

Optional `config.env` lines: `RUN_LIMIT` (default 6), `PREVIEW_LIMIT` (4),
`PORT_FROM`/`PORT_TO` (3100–3199).

## Logs and status

```bash
tail -f ~/.tiistai-runner/logs/runner.log
```

```bash
launchctl print gui/$UID/com.tiistai.claude-runner
```

## Uninstall

```bash
launchctl bootout gui/$UID/com.tiistai.claude-runner
```

```bash
rm ~/Library/LaunchAgents/com.tiistai.claude-runner.plist
```

Worktrees under `~/.tiistai-runner/worktrees` are git worktrees of your project
folders; remove them with `git worktree remove` or let **Hylkää** do it.

## Project settings (Tiistai → project → Asetukset → Claude)

| Field | Example (Tiistai) |
|---|---|
| Kansio | `/Users/you/Desktop/tuesday` |
| Asennus | `npm ci` |
| Tarkistukset | `npm test`, `npm run lint`, `npx tsc --noEmit` |
| Esikatselu | `npm run dev -- -H 127.0.0.1 -p {port}` |
| Esikatselun polku | `/projects` |
| Migraatiot | `supabase/migrations` |
| Migraation ajo | `psql -v ON_ERROR_STOP=1 --single-transaction "$DATABASE_URL" -f {file}` |
| Kirjautuminen | Supabase |
| Salaisuudet | `.env.local` |
| Salaiset muuttujat | `SUPABASE_SECRET_KEY`, `MCP_TOKEN`, `MAIL_ENCRYPTION_KEY`, `DATABASE_URL` |

Claude gets the secrets file without the secret variables. The preview,
screenshots and the migration command get all of it.

Previews must listen on 127.0.0.1 only (`-H 127.0.0.1` for Next.js): the runner
refuses a preview that other devices on the network can reach.

Note: while Claude builds, the preview runs Claude's own code with the full
secrets file. Withholding secrets stops accidents (Claude reading `.env.local`,
running a migration), not a deliberately hostile change.
