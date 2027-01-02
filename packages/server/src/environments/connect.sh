#!/bin/sh
# Installs a program from your Loft on this machine.
#
# It downloads the program into this user's home folder. ABOUT
#
# All is in a function that the last line calls: of a script that broke off on its way, a shell runs nothing. Loft puts
# TITLE, PROGRAM, CONNECTS, LOFT, AT, PIN, WORD, FILES and ANYWAY before it, or REFUSED: `linkScript.ts`.

main() {
  set -eu

  if [ -n "${REFUSED:-}" ]; then
    echo "$REFUSED" >&2
    exit 1
  fi
  if [ "$(id -u)" = 0 ]; then
    echo "$TITLE can't run as root. Run this command as a normal user." >&2
    exit 1
  fi
  system="$(uname -s) $(uname -m)"
  # Of each system a line: `Linux x86_64 <file> <sha256>`.
  found=$(printf '%s\n' "$FILES" | grep "^$system ") || {
    echo "$TITLE isn't available for this system: $system" >&2
    exit 1
  }
  hash=${found##* }
  file=${found% *}
  file=${file##* }

  folder=$(mktemp -d)
  trap 'rm -rf "$folder"' EXIT
  # Nobody vouches for the certificate of a Loft at home. That it is this Loft, its key says.
  set --
  [ -z "$PIN" ] || set -- --insecure --pinnedpubkey "sha256//$PIN"
  status=$(curl --silent --show-error --location "$@" --output "$folder/$PROGRAM" --write-out '%{http_code}' "$AT/link/files/$file")
  if [ "$status" = 503 ]; then
    # Loft couldn't get it itself, and says so.
    head -c 500 "$folder/$PROGRAM" >&2
    echo >&2
    exit 1
  elif [ "$status" != 200 ]; then
    echo "$AT answered $status when it was asked for $file." >&2
    exit 1
  fi
  if command -v sha256sum > /dev/null; then
    got=$(sha256sum < "$folder/$PROGRAM")
  else
    got=$(shasum -a 256 < "$folder/$PROGRAM")
  fi
  # The hash is of the same Loft as the file. It tells of a file that arrived broken, and of nothing else.
  if [ "${got%% *}" != "$hash" ]; then
    echo "The download was incomplete. Try again." >&2
    exit 1
  fi
  chmod 700 "$folder/$PROGRAM"
  # It puts itself where it stays. The rest of this script is what comes from the pipe, which it must not read.
  # shellcheck disable=SC2086 # They are several words.
  "$folder/$PROGRAM" $CONNECTS "$LOFT" ${WORD:+--invitation "$WORD"} ${PIN:+"--pin=$PIN"} ${ANYWAY:+"$ANYWAY"} < /dev/null
}

main
