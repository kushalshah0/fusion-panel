#!/bin/sh
# Makes the zip for a release from the last commit: tools/build-zip.sh [FILE]
# The extension store refuses links, so the pointers go in as plain files.
set -e
cd "$(dirname "$0")/.."
out=$(realpath "${1:-fusion-panel@kushalshah0.zip}")
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
mkdir "$dir/links"
git archive HEAD | tar -x -C "$dir/links"
cp -rL "$dir/links" "$dir/files"
rm -f "$out"
cd "$dir/files" && zip -qr9 "$out" .
