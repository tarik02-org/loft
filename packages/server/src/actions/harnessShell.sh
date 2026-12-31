#!/bin/sh
# Avoid the new-user wizard in a fresh home and startup files that can replace the harness's PATH.
shell=${SHELL:-bash}
case ${shell##*/} in
  zsh) exec env "$@" "$shell" -f -i ;;
  fish) exec env "$@" "$shell" --no-config -i ;;
  *) exec env "$@" "$shell" -i ;;
esac
