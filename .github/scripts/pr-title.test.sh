#!/usr/bin/env bash
set -eu

check() {
  local output status=0
  output=$(bash .github/scripts/pr-title.sh "$2" 2>&1) || status=$?
  if [[ $status != "$1" ]]; then
    printf 'Expected exit %s for title: %s\n' "$1" "$2" >&2
    echo "$output" >&2
    exit 1
  fi
}

check 0 'make changed files subtle and clickable'
check 0 'show terminal colors in command cards without sending escapes to models'
check 0 'edit problems, keep comments and link issues and pull requests'
check 0 'show the URL scheme https: in links'
check 0 "show $(printf '%095d' 0)"
check 1 "show $(printf '%096d' 0)"
check 1 'feat(web): make changed files subtle'
check 1 'fix: something'
check 1 'chore: update packages'
check 1 'refactor(scope)!: change the API'
check 1 'Fix: something'
check 1 'ci,plugin: deduplicate builds'
check 1 'Remove legacy server paths'
check 1 'make changed files subtle.'
check 1 'WIP: something'
check 1 '[WIP] something'
check 1 'wip something'
check 1 '1 change'
check 1 ''
