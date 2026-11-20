#!/usr/bin/env bash
# Skadi build: the steps of mrc-ide/skadi-action up to and including Skadi's builder, which compiles
# stores/prevail/model.R (PREVAIL's odin2 model, unchanged) to JavaScript with odin.api and validates the store
# (config, forms, and the 39 country x disease form assets against the model's parameters):
#   1. check out mrc-ide/skadi at SKADI_REF (pinned; skadi-action takes the tip of a branch)
#   2. odin.api on :8001: Skadi's own scripts/run-deps-prod.sh (docker, mrcide/odin.api at Skadi's pinned tag), or,
#      without docker, scripts/odin_api_local.mjs (R with odin2 @52a037f, the same code odin.api runs)
#   3. npm ci in Skadi, then npx tsx ./src/builder/builder.ts <this repo>  -> build/stores/prevail/*
#   4. hoist property lookups in the generated update() (scripts/optimise_model.mjs; bit-identical, ~5x faster)
# skadi-action would then build Skadi's own front end; this site has its own (scrollytelling, explorer, briefs), so
# we stop after the builder. See NOTES_FOR_SKADI.md.
set -euo pipefail

SKADI_REF="${SKADI_REF:-21358ec064f3f74ac69e3881e6af2d9f3c4cf38f}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SKADI_DIR="${SKADI_DIR:-$ROOT/.skadi}"

if [ ! -d "$SKADI_DIR/.git" ]; then
  git clone --quiet https://github.com/mrc-ide/skadi.git "$SKADI_DIR"
fi
git -C "$SKADI_DIR" fetch --quiet origin new-skadi-chart-interface || true
git -C "$SKADI_DIR" checkout --quiet --detach "$SKADI_REF"
echo "skadi at $(git -C "$SKADI_DIR" rev-parse --short HEAD)"

STANDIN_PID=""
if ! curl -sf http://localhost:8001/ > /dev/null; then
  if command -v docker > /dev/null && [ -z "${ODIN_API_LOCAL:-}" ]; then
    (cd "$SKADI_DIR" && ./scripts/run-deps-prod.sh)
  else
    echo "no docker: starting the odin.api stand-in (scripts/odin_api_local.mjs)"
    node "$ROOT/scripts/odin_api_local.mjs" &
    STANDIN_PID=$!
    trap '[ -n "$STANDIN_PID" ] && kill $STANDIN_PID 2>/dev/null || true' EXIT
  fi
fi
for i in $(seq 1 60); do
  curl -sf http://localhost:8001/ > /dev/null && break
  sleep 2
done
curl -sf http://localhost:8001/ | head -c 300; echo

(cd "$SKADI_DIR" && npm ci --no-audit --no-fund --silent)
(cd "$SKADI_DIR" && npx tsx ./src/builder/builder.ts "$ROOT")

# the builder runs its stores without awaiting them; wait for the outputs and check them
for i in $(seq 1 120); do
  [ -s "$ROOT/build/stores/prevail/model.json" ] && [ -s "$ROOT/build/stores/prevail/forms.json" ] && break
  sleep 1
done
node -e '
const fs = require("fs");
const m = JSON.parse(fs.readFileSync(process.argv[1] + "/build/stores/prevail/model.json"));
if (typeof m.generator !== "string" || m.metadata.time !== "discrete") throw new Error("bad model.json");
console.log("model.json:", m.generator.length, "chars of JavaScript,", m.metadata.variables.length, "variables,",
            m.metadata.parameters.length, "parameters");
' "$ROOT"
node "$ROOT/scripts/optimise_model.mjs" "$ROOT/build/stores/prevail/model.json" "$ROOT/build/model.opt.json"

# record what built it, for the page's provenance
node -e '
const fs = require("fs");
const [root, sha, api] = process.argv.slice(1);
const v = JSON.parse(api).data;
fs.writeFileSync(root + "/build/skadi-info.json", JSON.stringify({ skadi_sha: sha, odin_api: v["odin.api"], odin2: v.odin2 ?? v.odin, odinjs: v.odinjs }, null, 2));
' "$ROOT" "$(git -C "$SKADI_DIR" rev-parse HEAD)" "$(curl -sf http://localhost:8001/)"
cat "$ROOT/build/skadi-info.json"
