#!/usr/bin/env bash
# Pack this checkout's @sordo/core and run `sordo dev` in a consumer app against it.
# Usage: scripts/test-in-app.sh <app dir> [port]
set -euo pipefail
APP="$(cd "${1:?usage: scripts/test-in-app.sh <app-dir> [port]}" && pwd)"
PORT="${2:-3390}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PACK="$ROOT/.pack"

(cd "$ROOT" && bun install >/dev/null)
rm -rf "$PACK" && mkdir -p "$PACK"
(cd "$ROOT/packages/sordo" && bun pm pack --destination "$PACK" >/dev/null)
TGZ="$(ls "$PACK"/sordo-core-*.tgz)"
echo "→ packed $TGZ"

cd "$APP"
TGZ="$TGZ" bun -e '
const p = await Bun.file("package.json").json();
p.dependencies["@sordo/core"] = "file:" + process.env.TGZ;
await Bun.write("package.json", JSON.stringify(p, null, "\t") + "\n");'
bun install --force >/dev/null
echo "→ @sordo/core resolves to $(realpath node_modules/@sordo/core)"
if grep -q buildClient node_modules/@sordo/core/src/dev/client.ts; then
  echo "✓ patched @sordo/core installed"
else
  echo "✗ still the old @sordo/core — fix not installed"; exit 1
fi

rm -rf app/sordo-gen app/.sordo
echo "→ starting sordo dev on :$PORT (Ctrl+C to stop)"
echo "  pass = page loads, and app/sordo-gen has no server-entry.ts"
exec bunx sordo dev --port "$PORT"
