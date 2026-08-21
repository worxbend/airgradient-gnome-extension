#!/usr/bin/env bash
# Runs the Shexli static analyzer over a packed bundle.
#
# Shexli is the analyzer extensions.gnome.org points at from its upload page. It
# checks the same review guidelines a human reviewer applies, so running it
# before submitting catches packaging and lifecycle problems days earlier than
# the review queue would.
#
# Usage: validate.sh [ZIP_OR_DIRECTORY]   (defaults to the packed dist zip)
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

TARGET="${1:-dist/airgradient@worxbend.dev.shell-extension.zip}"
VENV_DIR="${SHEXLI_VENV:-builddir/shexli-venv}"

if [[ ! -e "${TARGET}" ]]; then
    echo "Nothing to validate at ${TARGET}. Run 'npm run pack' first." >&2
    exit 1
fi

if [[ ! -x "${VENV_DIR}/bin/shexli" ]]; then
    echo "Installing shexli into ${VENV_DIR}"
    python3 -m venv "${VENV_DIR}"

    # shexli 0.2.1 does not constrain its tree-sitter dependency, and
    # tree-sitter 0.26 is ABI-incompatible with the tree-sitter-javascript 0.25
    # that shexli pulls in: the pair segfaults partway through the analysis,
    # nondeterministically and with no output at all. Pinning the runtime to the
    # matching 0.25 series keeps the analyzer from silently dying mid-run and
    # reporting a clean bill of health.
    "${VENV_DIR}/bin/pip" install --quiet --upgrade shexli "tree-sitter~=0.25.0"
fi

"${VENV_DIR}/bin/shexli" "${TARGET}"
