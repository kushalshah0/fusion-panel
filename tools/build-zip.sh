#!/bin/sh
# Makes the zip for a release from the last commit: tools/build-zip.sh [FILE]
# The extension store refuses links and more than 5 MB of unpacked files.
set -e
cd "$(dirname "$0")/.."
out=$(realpath "${1:-fusion-panel@kushalshah0.zip}")
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
git archive HEAD | tar -x -C "$dir"
size=$(find "$dir" -type f -printf '%s\n' | awk '{ n += $1 } END { print n }')
[ -z "$(find "$dir" -type l)" ] || { echo "There are links in the release" >&2; exit 1; }
[ "$size" -le 5242880 ] || { echo "Too big for the store: $size bytes" >&2; exit 1; }
rm -f "$out"
cd "$dir" && zip -qr9 "$out" .
echo "$out: $size bytes unpacked"
