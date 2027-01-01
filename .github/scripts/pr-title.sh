#!/usr/bin/env bash
set -eu

export LC_ALL=C.UTF-8
title=$1

if [[ ! $title =~ ^[a-z] ]]; then
  reason='Start with a lowercase letter (a-z).'
elif [[ $title =~ ^[^[:space:]:]+: || $title =~ ^wip([[:space:]]|$) ]]; then
  reason='Remove the prefix. Use a draft pull request for work in progress.'
elif [[ $title =~ \.[[:space:]]*$ ]]; then
  reason='Remove the final period.'
elif (( ${#title} > 100 )); then
  reason='Shorten the title to at most 100 characters.'
else
  exit 0
fi

printf 'Rejected title: %s\n' "$title" >&2
printf '::error::%s Use the English imperative, for example: make changed files subtle and clickable\n' "$reason" >&2
exit 1
