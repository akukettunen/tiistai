#!/bin/bash
# Installs the Claude ticket runner as a login agent on this Mac.
#   scripts/claude-runner/install.sh [git-ref]     (default: origin/main)
# Safe to run again: it updates the runner's checkout and restarts it.
set -euo pipefail

REF="${1:-origin/main}"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
RUNNER_HOME="$HOME/.tiistai-runner"
SELF="$RUNNER_HOME/self"
CONFIG="$RUNNER_HOME/config.env"
LABEL="com.tiistai.claude-runner"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

# Value of KEY in a dotenv file, without quotes (no sourcing).
get() {
  [ -f "$2" ] || return 0
  grep -E "^(export[[:space:]]+)?$1=" "$2" | tail -1 | sed -E "s/^(export[[:space:]]+)?$1=//; s/^[\"']//; s/[\"']$//"
}

mkdir -p "$RUNNER_HOME/worktrees" "$RUNNER_HOME/runs" "$RUNNER_HOME/logs"

# --- config.env (mode 600) ----------------------------------------------------
ENV_LOCAL="$REPO/.env.local"
URL="$(get NEXT_PUBLIC_SUPABASE_URL "$ENV_LOCAL")"
KEY="$(get SUPABASE_SECRET_KEY "$ENV_LOCAL")"
OWNER="$(get MCP_OWNER_ID "$ENV_LOCAL")"
if [ -z "$URL" ] || [ -z "$KEY" ] || [ -z "$OWNER" ]; then
  echo "Tiedostosta $ENV_LOCAL puuttuu NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY tai MCP_OWNER_ID." >&2
  exit 1
fi
umask 077
{
  echo "SUPABASE_URL=$URL"
  echo "SUPABASE_SECRET_KEY=$KEY"
  echo "OWNER_ID=$OWNER"
  # Keep the developer's own additions (CLAUDE_CODE_OAUTH_TOKEN, RUN_LIMIT, …).
  if [ -f "$CONFIG" ]; then grep -vE '^(SUPABASE_URL|SUPABASE_SECRET_KEY|OWNER_ID)=' "$CONFIG" || true; fi
} > "$CONFIG.new"
mv "$CONFIG.new" "$CONFIG"
chmod 600 "$CONFIG"
umask 022
echo "✓ $CONFIG"

# --- the runner's own checkout --------------------------------------------------
git -C "$REPO" fetch --quiet origin
if [ -d "$SELF" ]; then
  git -C "$SELF" fetch --quiet origin
  git -C "$SELF" checkout --quiet --detach "$REF"
else
  git -C "$REPO" worktree add --quiet --detach "$SELF" "$REF"
fi
(cd "$SELF" && npm ci --silent && npx playwright install chromium >/dev/null)
echo "✓ $SELF ($(git -C "$SELF" rev-parse --short HEAD))"

# --- Claude on the subscription -------------------------------------------------
if ! command -v claude >/dev/null; then
  echo "claude-komentoa ei löydy PATHista. Asenna Claude Code ja aja tämä uudelleen." >&2
  exit 1
fi
TOKEN="$(get CLAUDE_CODE_OAUTH_TOKEN "$CONFIG")"
if ! env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN ${TOKEN:+CLAUDE_CODE_OAUTH_TOKEN="$TOKEN"} \
  claude -p "Vastaa pelkästään: ok" --model claude-haiku-5-5 --max-budget-usd 0.05 >/dev/null 2>&1; then
  cat >&2 <<EOF
Claude ei vastannut tilauksellasi. Aja:
  claude setup-token
ja lisää tulostunut token riville
  CLAUDE_CODE_OAUTH_TOKEN=...
tiedostoon $CONFIG, sitten aja tämä skripti uudelleen.
EOF
  exit 1
fi
echo "✓ claude vastaa tilauksella"

# --- launchd ---------------------------------------------------------------------
mkdir -p "$(dirname "$PLIST")"
sed -e "s|__HOME__|$HOME|g" -e "s|__PATH__|$PATH|g" "$SELF/scripts/claude-runner/$LABEL.plist" > "$PLIST"
launchctl bootout "gui/$UID/$LABEL" 2>/dev/null || true
# bootout returns before the old runner has stopped; bootstrapping too early fails with "5: Input/output error".
for _ in $(seq 1 30); do
  launchctl print "gui/$UID/$LABEL" >/dev/null 2>&1 || break
  sleep 1
done
launchctl bootstrap "gui/$UID" "$PLIST"
echo "✓ käynnissä: launchctl print gui/$UID/$LABEL · loki: $RUNNER_HOME/logs/runner.log"
