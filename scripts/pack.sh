#!/usr/bin/env bash
# Builds the installable extension zip.
#
# `gnome-extensions pack` only bundles extension.js, prefs.js, metadata.json and
# stylesheet.css by default, so every other shipped module has to be listed as an
# --extra-source. The list lives here alone; scripts/check.sh reuses it by
# calling this script with a throwaway output directory, so a new module can
# never be packaged in one path and forgotten in the other.
#
# Usage: pack.sh [OUT_DIR]
#
# The version shipped in the bundle comes from the git tag, never from a number
# committed to the repository - see resolve_version_name below.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

OUT_DIR="${1:-dist}"
mkdir -p "$OUT_DIR"

# extensions.gnome.org assigns the numeric `version` field itself, so the only
# version an extension may declare is the human-readable `version-name`. It must
# match /^(?!^[. ]+$)[a-zA-Z0-9 .]{1,16}$/ - notably, no hyphens, which rules out
# tags like "v1.2.0-rc1" and any `git describe` output.
#
# The value comes from $EXTENSION_VERSION when set (CI passes the release tag),
# otherwise from an exact tag on HEAD. A working tree that is not sitting on a
# tag produces no version-name at all: an untagged development build should not
# claim to be a release, and the field is optional.
resolve_version_name() {
    local candidate="${EXTENSION_VERSION:-}"

    if [[ -z "${candidate}" ]]; then
        candidate="$(git describe --tags --exact-match 2>/dev/null || true)"
    fi

    candidate="${candidate#v}"

    if [[ -z "${candidate}" ]]; then
        return 0
    fi

    if ! [[ "${candidate}" =~ ^[a-zA-Z0-9\ .]{1,16}$ ]] ||
        [[ "${candidate}" =~ ^[.\ ]+$ ]]; then
        echo "Version '${candidate}' is not a valid metadata.json version-name." >&2
        echo "It must be 1-16 characters of letters, numbers, spaces and periods," >&2
        echo "must contain at least one letter or number, and may not contain" >&2
        echo "hyphens. See https://gjs.guide/extensions/overview/anatomy.html" >&2
        return 1
    fi

    printf '%s' "${candidate}"
}

VERSION_NAME="$(resolve_version_name)"

# metadata.json is stamped in place and restored afterwards, so a local pack
# never leaves the working tree dirty.
if [[ -n "${VERSION_NAME}" ]]; then
    cp metadata.json metadata.json.orig
    trap 'mv -f metadata.json.orig metadata.json' EXIT

    VERSION_NAME="${VERSION_NAME}" python3 - <<'PY'
import json
import os

with open("metadata.json", encoding="utf-8") as handle:
    metadata = json.load(handle)

# Inserted after "shell-version" to keep the file's field order stable.
stamped = {}
for key, value in metadata.items():
    stamped[key] = value
    if key == "shell-version":
        stamped["version-name"] = os.environ["VERSION_NAME"]

with open("metadata.json", "w", encoding="utf-8") as handle:
    json.dump(stamped, handle, indent=2)
    handle.write("\n")
PY

    echo "Packing version-name ${VERSION_NAME}"
else
    echo "Packing an untagged development build (no version-name)"
fi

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
