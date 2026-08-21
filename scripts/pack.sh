#!/usr/bin/env bash
# Builds the installable extension zip.
#
# `gnome-extensions pack` only bundles extension.js, prefs.js, metadata.json and
# stylesheet.css by default, so every other shipped module has to be listed as an
# --extra-source. The list lives here alone; scripts/check.sh reuses it by
# calling this script with a throwaway output directory, so a new module can
# never be packaged in one path and forgotten in the other.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

OUT_DIR="${1:-dist}"
mkdir -p "$OUT_DIR"

gnome-extensions pack . \
    --force \
    --out-dir "$OUT_DIR" \
    --extra-source airgradientAlerts.js \
    --extra-source airgradientHttpClient.js \
    --extra-source airgradientPopup.js \
    --extra-source airgradientPresentation.js \
    --extra-source airgradientSensors.js \
    --extra-source desktopConfig.js \
    --extra-source desktopConfigMonitor.js \
    --extra-source desktopConfigStore.js \
    --extra-source prefs.js \
    --extra-source stylesheet.css
