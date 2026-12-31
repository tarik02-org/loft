#!/bin/sh
# Prints what a host for sandboxes has not, a line each: `onEnvironments.ts`.

# The services of a user are asked by a socket in there.
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
me=$(id -un)

if [ "$(uname -s)" = Darwin ]; then
  echo 'Linux. For a Mac, choose “Another server” and run the command there'
  exit
fi
if [ "$(uname -s)" != Linux ]; then
  echo "Linux"
  exit
fi
case $(uname -m) in
  x86_64 | aarch64) ;;
  *) echo "an x86_64 or arm64 processor" ;;
esac
[ "$(id -u)" != 0 ] || echo "a user other than root"
if [ ! -e /dev/kvm ]; then
  echo "KVM (/dev/kvm)"
elif ! (exec 3<> /dev/kvm) 2> /dev/null; then
  echo "access to /dev/kvm for $me (the group kvm)"
fi
libc=$(getconf GNU_LIBC_VERSION 2> /dev/null)
minor=${libc#glibc 2.}
case $minor in
  "" | *[!0-9]*) minor=0 ;;
esac
[ "$minor" -ge 28 ] || echo "glibc 2.28 or newer"
systemctl --user show --property=Version > /dev/null 2>&1 || echo "systemd for $me"
command -v curl > /dev/null || echo "curl"
exit 0
