#!/bin/sh
# Prints what a system knows of its processes and of what they listen on, in parts with `---` between them. `listening.ts`
# reads it. Linux says it in files, so it needs no program that a small image may lack.
if [ -r /proc/net/tcp ]; then
  echo linux
  echo ---
  # Those that listen.
  cat /proc/net/tcp /proc/net/tcp6 2> /dev/null | grep ' 0A '
  echo ---
  # shellcheck disable=SC2010 # Names are numbers here, and it is what they lead to that counts.
  ls -l /proc/[0-9]*/fd 2> /dev/null | grep -e ':$' -e 'socket:'
  echo ---
  cat /proc/[0-9]*/stat 2> /dev/null | cut -d ' ' -f 1-16
  echo ---
  head -c 200 /proc/[0-9]*/cmdline 2> /dev/null
else
  echo other
  echo ---
  lsof -nP -iTCP -sTCP:LISTEN -Fpcn 2> /dev/null
  echo ---
  ps -axo pid=,ppid=
fi
exit 0
