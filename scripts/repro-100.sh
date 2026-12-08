#!/usr/bin/env bash
# Repro for #100 in a throwaway workspace (~/sordo-repro-100); touches no other project.
# Usage: scripts/repro-100.sh before|after
#   before = @sordo/core 1.0.1 from npm (expected to FAIL on an affected Mac)
#   after  = @sordo/core packed from this checkout (expected to PASS)
set -euo pipefail
MODE="${1:?usage: scripts/repro-100.sh before|after}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
R="${SORDO_REPRO_DIR:-$HOME/sordo-repro-100}"
echo "bun $(bun --version) · $(uname -sm) · mode=$MODE · $(git -C "$ROOT" rev-parse --short HEAD)"

if [ "$MODE" = after ]; then
  (cd "$ROOT" && bun install >/dev/null 2>&1)
  rm -rf "$ROOT/.pack" && mkdir -p "$ROOT/.pack"
  (cd "$ROOT/packages/sordo" && bun pm pack --destination "$ROOT/.pack" >/dev/null)
  DEP="file:$(ls "$ROOT"/.pack/sordo-core-*.tgz)"
else
  DEP="1.0.1"
fi

pkill -f "$R/" 2>/dev/null || true
rm -rf "$R" && mkdir -p "$R/apps"
cd "$R"
echo '{ "name": "sordo-repro-100", "private": true, "workspaces": ["apps/*"] }' > package.json
printf '[install]\nlinker = "isolated"\n' > bunfig.toml
for T in bun edge; do
  cp -R "$ROOT/packages/create-sordo/templates/default" "apps/$T"
  mkdir -p "apps/$T/app/styles"
  echo '.brand { color: rebeccapurple; }' > "apps/$T/app/styles/app.css"
  cat > "apps/$T/sordo.config.ts" <<CFG
import { defineConfig } from "@sordo/core/config";
export default defineConfig({ target: "$T", css: "app/styles/app.css" });
CFG
  cat > "apps/$T/package.json" <<PKG
{ "name": "repro-$T", "private": true, "type": "module",
  "dependencies": { "@sordo/core": "$DEP", "react": "^19.2.0", "react-dom": "^19.2.0" } }
PKG
done
bun install >/dev/null 2>&1
echo "→ @sordo/core: $(realpath apps/bun/node_modules/@sordo/core)"

RESULT=0
PORT=3390
for T in bun edge; do
  PORT=$((PORT + 1))
  LOG="$R/dev-$T.log"
  (cd "apps/$T" && exec bunx sordo dev --port "$PORT" --no-open >"$LOG" 2>&1) &
  STATUS=TIMEOUT
  for _ in $(seq 1 90); do
    sleep 1
    if grep -q "Sordo dev ready" "$LOG"; then
      sleep 1
      CODE=$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$PORT/" || true)
      [ "$CODE" = 200 ] && STATUS=PASS || STATUS="FAIL (GET / → $CODE)"
      break
    fi
    if grep -qiE "error|Unseekable" "$LOG"; then STATUS=FAIL; break; fi
  done
  GEN=$(ls "apps/$T/app/sordo-gen" 2>/dev/null | tr '\n' ' ')
  echo "[$T] $STATUS   sordo-gen: ${GEN:-<none>}"
  [ "$STATUS" = PASS ] || { RESULT=1; sed 's/^/    /' "$LOG" | tail -20; }
  pkill -f "$R/" 2>/dev/null || true
  sleep 1
done
exit $RESULT
