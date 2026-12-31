#!/bin/sh
# Git asks this for a login, once its files have none. $1 is which host it is for.
[ "$2" = get ] || exit 0
# What is asked after this may know one. `echo` knows none: npm and others set it so that nobody is asked.
case ${GIT_ASKPASS-$(git config core.askPass || printf %s "$SSH_ASKPASS")} in
  '' | echo) ;;
  *) exit 0 ;;
esac
helpers=$(git config --get-regexp '^credential\.(.*\.)?helper$')
case ${helpers##*'loft.login)" loft '} in
  *' '*) exit 0 ;;
esac
git config "loft.login$1" >&2
echo quit=1
