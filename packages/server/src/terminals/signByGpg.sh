#!/bin/sh
# `gpg` as Git calls it. It would only pass on a hash, which can be of anything. So the text goes to the server, by the
# program that GnuPG has for talking to its agent, and the whole signature comes back. The agent is beside this file.
for one; do [ "$one" = --verify ] && exec gpg "$@"; done
folder=${0%/*}
text=$(mktemp) && trap 'rm -f "$text"' EXIT && cat > "$text" || exit 1
said=$(GNUPGHOME="$folder" gpg-connect-agent --no-autostart --decode -S "$folder/agent.sock" "/definqfile OBJECT $text" SIGN /bye 2>&1)
made=$(printf '%s\n' "$said" | sed -n '/-----BEGIN PGP SIGNATURE-----/,/-----END PGP SIGNATURE-----/p' | sed 's/^D //')
if [ -z "$made" ]; then
  printf 'Not signed: %s\n' "$(printf '%s\n' "$said" | grep -v '^INQUIRE')" >&2
  exit 1
fi
printf '%s\n' "$made"
# Git looks for this line.
printf '\n[GNUPG:] SIG_CREATED \n' >&2
