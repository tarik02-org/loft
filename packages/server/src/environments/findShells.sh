#!/bin/sh
# Prints the paths of shells that can be started here. Those in `PATH` come first, as they are what a name means.
for name in bash zsh fish pwsh; do
  command -v "$name"
done
[ -r /etc/shells ] || exit 0
while read -r path; do
  case $path in
    /*) [ -x "$path" ] && printf '%s\n' "$path" ;;
  esac
done < /etc/shells
exit 0
