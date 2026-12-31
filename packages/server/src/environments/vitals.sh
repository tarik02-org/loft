#!/bin/sh
# Prints how a system does, in parts with `---` between them, with the room in its home folder and in those that are
# given. `readVitals.ts` reads it. Linux says it in files, so it needs little that a small image may lack.
if [ -r /proc/stat ]; then
  echo linux
  echo ---
  # Twice, as it counts from the start of the system.
  head -n 1 /proc/stat
  sleep 0.5 2> /dev/null || sleep 1
  cat /proc/stat | grep -E '^(cpu|btime)'
  echo ---
  cat /proc/loadavg
  echo ---
  head -n 5 /proc/meminfo
  echo ---
  grep '^PRETTY_NAME=' /etc/os-release 2> /dev/null || uname -sr
elif [ "$(uname -s)" = Darwin ]; then
  echo darwin
  echo ---
  iostat -n 0 -c 2 -w 1 | tail -n 1
  echo ---
  sysctl hw.logicalcpu hw.memsize hw.pagesize kern.boottime
  echo ---
  vm_stat
  echo ---
  echo "macOS $(sw_vers -productVersion)"
else
  echo other
  exit 0
fi
echo ---
for folder in "$HOME" "$@"; do
  # One that is not there has no second line.
  printf '> %s\n' "$folder"
  df -Pk "$folder" 2> /dev/null | tail -n +2
done
exit 0
