#!/bin/sh
# `mark program arguments…`; says at the end of what the program printed how it ended: `endMark.ts`.
#
# Both streams get the mark, as each is read by itself. The shell keeps its own remarks to itself, such as that the program
# was killed, and lives through an interrupt that a person types, which is the program's.
mark=$1
shift
trap : INT QUIT
exec 3>&2 2> /dev/null
(exec "$@") 2>&3 3>&-
code=$?
printf '%s%s\a' "$mark" "$code"
printf '%s%s\a' "$mark" "$code" >&3
# It only has to be longer than a reader can be kept waiting.
sleep 10 3>&-
exit "$code"
