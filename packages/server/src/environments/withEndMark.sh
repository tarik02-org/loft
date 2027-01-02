#!/bin/sh
# `mark report program arguments…`; says at the end of what the program printed how it ended: `endMark.ts`.
#
# Both streams get the mark, as each is read by itself. The shell keeps its own remarks to itself, such as that the program
# was killed, and lives through an interrupt that a person types, which is the program's.
mark=$1
trap : INT QUIT
exec 3>&2 2> /dev/null
(
  # A successful exec replaces the shell and its EXIT trap, even for a program that then exits 127.
  if [ "$2" = exec ]; then trap 'printf "%s+%s\a" "$mark" "$?"' EXIT; fi
  shift 2
  exec "$@"
) 2>&3 3>&-
code=$?
printf '%s%s\a' "$mark" "$code"
printf '%s%s\a' "$mark" "$code" >&3
# It only has to be longer than a reader can be kept waiting.
sleep 10 3>&-
exit "$code"
