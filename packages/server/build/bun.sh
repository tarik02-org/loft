#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/.."

mode=${1:-bun}
flags=()
entry=launcher.mjs
case "$mode" in
  bun) ;;
  bytecode) flags=(--bytecode --format=esm) ;;
  aot)
    # The AOT executable has no CLI for the cluster child.
    flags=(--aot --aot-allow-code-from-disk)
    entry=server.mjs
    ;;
  *) exit 2 ;;
esac

grep -q 'from "node:sea"' dist/binary/launcher.mjs
grep -q 'start("launcher.mjs")' dist/binary/launcher.mjs
sed -e 's#from "node:sea"#from "../../build/bunAssets.mjs"#' \
    -e "s/start(\"launcher.mjs\")/start(\"$entry\")/" \
    dist/binary/launcher.mjs >dist/binary/bun.mjs
bun build --compile --compile-autoload-package-json "${flags[@]}" \
    dist/binary/bun.mjs --outfile "dist/binaries/loft-$mode"
