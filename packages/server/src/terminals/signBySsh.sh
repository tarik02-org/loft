#!/bin/sh
# `ssh-keygen` as Git calls it, with an agent of its own, which is beside this file. Pushing goes on with the agent that the
# person has there, and this one signs nothing but commits.
SSH_AUTH_SOCK="${0%/*}/agent.sock" exec ssh-keygen "$@"
