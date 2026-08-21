#!/usr/bin/env bash
# The full repository check, also run by CI.
#
# The npm steps are skipped when node_modules is absent so the packaging check
# still works on a machine with only GNOME tooling installed.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [[ -d node_modules ]]; then
    npm run smoke
fi

# Verifies the bundle composition without leaving a zip behind.
PACK_DIR="$(mktemp -d)"
trap 'rm -rf "$PACK_DIR"' EXIT
./scripts/pack.sh "$PACK_DIR" >/dev/null

if [[ -d node_modules ]]; then
    npm run lint
    npm run typecheck
fi
