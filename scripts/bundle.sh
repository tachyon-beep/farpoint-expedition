#!/bin/sh
# Build from a clean release checkout. Keep the lockfile and synthetic fixtures,
# never a live ledger, generated pilot configuration, or study material.
set -eu
cd "$(dirname "$0")/.."
export LC_ALL=C
name=farpoint-flight
archive="$name-$(node -p 'require("./package.json").version').tar.gz"
set -- LICENSE NOTICE CITATION.cff README.md MISSION_OPERATIONS.md ENDURANCE.md EXPEDITION.md .gitignore \
  docs/farpoint.svg docs/index.html docs/tern.js \
  package.json package-lock.json tsconfig.json scripts/bundle.sh \
  benchmark.ts evaluate.ts ledger.ts mcp.ts server.ts \
  sim/*.ts ops/*.ts ops/endurance/*.ts ops/expedition/*.ts \
  web/*.html web/*.css web/*.ts test/*.ts \
  test/fixtures/7de6e865e3.json test/fixtures/7de6e865e3.sqlite.gz \
  test/fixtures/expedition-desk-desktop.webp test/fixtures/expedition-desk-mobile.webp \
  test/fixtures/expedition-operator-desktop.webp test/fixtures/expedition-operator-mobile.webp
for path do
  if [ ! -f "$path" ] || [ -L "$path" ]; then
    echo "Expected a regular release file: $path" >&2
    exit 1
  fi
done
mkdir -p dist
tar --format=ustar --owner=0 --group=0 --numeric-owner --mtime=@0 --mode=0644 \
  --no-recursion --transform="s,^,$name/," -czf "dist/$archive" -- "$@"
cd dist
sha256sum "$archive" > "$archive.sha256"
cat "$archive.sha256"
