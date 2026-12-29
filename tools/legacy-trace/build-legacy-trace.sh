#!/bin/sh
# Build a test executable outside the source tree and print its absolute path.
set -eu
if [ "$#" -gt 1 ]; then
    echo "Usage: build-legacy-trace.sh [MAC50G_ROOT]" >&2
    exit 2
fi
here=$(CDPATH='' cd "$(dirname "$0")" && pwd)
root=$(CDPATH='' cd "${1:-$here/../..}" && pwd)
core="$root/Sources/Emu48LegacyCore"
test -r "$core/include/Emu48LegacyCore.h" || {
    echo "Missing Emu48LegacyCore public header under $core" >&2
    exit 1
}
# A revision label is only useful if it identifies the core being observed.
revision=$(git -C "$root" rev-parse --short=7 HEAD)
changes=$(git -C "$root" status --porcelain --untracked-files=all -- Sources/Emu48LegacyCore)
if [ -n "$changes" ]; then
    echo "Cannot label a modified Emu48LegacyCore with its committed revision." >&2
    exit 1
fi
out=$(mktemp -d "${TMPDIR:-/tmp}/mac50g-legacy-trace.XXXXXXXX")
# Match the Swift package's C target without linking the host application.
"${CC:-clang}" -O2 -D_USRDLL -fno-strict-aliasing -I"$core/include" \
    "-DMAC50G_REVISION=\"$revision\"" \
    "$here/legacy-trace.c" "$core"/*.c "$core"/Legacy/*.c -o "$out/legacy-trace"
printf '%s\n' "$out/legacy-trace"
