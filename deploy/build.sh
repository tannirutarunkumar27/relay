#!/usr/bin/env bash
# Builds Relay from GitHub and emits a Vercel Build Output API (v3) bundle: static SPA + one Node function.
# Deploy this folder (3 tiny files) with any Vercel deploy method; the source of truth stays in the repo.
#   REPO (default tannirutarunkumar27/relay) · REF (default main)
set -euo pipefail
ROOT="$(pwd)"
OUT="$ROOT/.vercel/output"
git clone --depth 1 --branch "${REF:-main}" "https://github.com/${REPO:-tannirutarunkumar27/relay}.git" src
cd src
npm install --no-audit --no-fund
npm run build -w apps/web

mkdir -p "$OUT/static" "$OUT/functions/api.func"
cp -r apps/web/dist/. "$OUT/static/"

# One self-contained ESM bundle for the API (migrate-on-boot + optional demo seed live in api/index.ts)
npx esbuild api/index.ts --bundle --platform=node --target=node22 --format=esm \
  --external:pg-native --external:bufferutil --external:utf-8-validate \
  --banner:js="import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" \
  --outfile="$OUT/functions/api.func/index.mjs"
cp -r apps/api/migrations "$OUT/functions/api.func/migrations"

cat > "$OUT/functions/api.func/.vc-config.json" <<'JSON'
{ "runtime": "nodejs22.x", "handler": "index.mjs", "launcherType": "Nodejs", "shouldAddHelpers": false, "maxDuration": 60 }
JSON
cat > "$OUT/config.json" <<'JSON'
{
  "version": 3,
  "routes": [
    { "src": "/assets/(.*)", "headers": { "cache-control": "public, max-age=31536000, immutable" }, "continue": true },
    { "handle": "filesystem" },
    { "src": "/api/(.*)", "dest": "/api" },
    { "src": "/(.*)", "dest": "/index.html" }
  ]
}
JSON
echo "build output ready: $(du -sh "$OUT" | cut -f1)"
