import type { ThreadId } from "@loft/domain/Thread";
import * as Iso from "@loft/utils/Iso";
import * as Effect from "effect/Effect";

import { MOST } from "../../contract/adapting.ts";
import { commentsOf, shortCommit } from "../../contract/Forge.ts";
import type { CommitRef, Entry, ItemRef } from "../../contract/Forge.ts";
import type { IssueRead, PullRead } from "./answers.ts";
import { makeKit, said, trackedOf } from "./kit.ts";

/** Hosts are asked for no more than these. */
const moreOf = (entries: ReadonlyArray<Entry>) =>
  entries.flatMap(commentsOf).length < MOST ? {} : { areThereMoreComments: true as const };

/** Reads pull requests and issues for agents: by a tool, or because a message speaks of one. */
export const makeTelling = Effect.fn("makeTelling")(function* () {
  const { reading, named, naming, relatedTo } = yield* makeKit();
  return {
    pull: Effect.fnUntraced(function* (ref: ItemRef, threadId: ThreadId) {
      const read = yield* reading.pull(ref, threadId);
      const { stack } = read;
      const nameOf = yield* naming;
      return {
        pull: nameOf(read.ref),
        url: read.url,
        title: read.title,
        state: read.state,
        by: read.author?.login ?? null,
        head: read.head,
        base: read.base,
        commit: read.commit,
        ...(stack === undefined
          ? {}
          : {
              stack: {
                position: stack.position,
                base: stack.base,
                layers: stack.layers.map(({ number, title, state, checked }) => ({
                  pull: nameOf({ ...ref, number }),
                  title,
                  state,
                  checks: checked,
                })),
              },
            }),
        merging: read.merging,
        review: read.reviewed,
        reviewers: read.reviewers.map(({ login }) => login),
        assigned: read.assignees.map(({ login }) => login),
        labels: read.labels.map(({ name }) => name),
        text: read.body,
        checks: read.checks.map(({ id, name, state, description, hasLog, run }) => ({
          name,
          state,
          ...(description === null ? {} : { description }),
          ...(hasLog ? { check: id } : {}),
          ...(run === undefined ? {} : { run }),
        })),
        conversation: read.entries.map(said),
        ...moreOf(read.entries),
      } satisfies PullRead;
    }),
    commit: Effect.fnUntraced(function* (ref: CommitRef, threadId: ThreadId) {
      const read = yield* reading.commit(ref, threadId);
      const { accountId, repository, pull } = ref;
      return {
        commit: `${repository}@${shortCommit(read.id)}`,
        id: read.id,
        url: read.url,
        ...(pull === undefined ? {} : { pull: yield* named({ accountId, repository, kind: "pull", number: pull }) }),
        title: read.title,
        by: read.author?.login ?? null,
        at: Iso.of(read.at),
        text: read.body,
        files: read.files.map(({ path, from, kind, added, removed }) => ({
          path,
          ...(from === null ? {} : { from }),
          kind,
          ...(added === null || removed === null ? {} : { added, removed }),
        })),
        ...(read.isCut ? { areThereMoreFiles: true } : {}),
      };
    }),
    issue: Effect.fnUntraced(function* (ref: ItemRef, threadId: ThreadId) {
      const read = yield* reading.issue(ref, threadId);
      return {
        issue: yield* named(read.ref),
        url: read.url,
        title: read.title,
        state: read.state,
        ...trackedOf(read),
        by: read.author?.login ?? null,
        assigned: read.assignees.map(({ login }) => login),
        labels: read.labels.map(({ name }) => name),
        ...(read.moves === undefined
          ? {}
          : {
              canMoveTo: read.moves.map(({ name, to }) => ({ status: to.name, by: name })),
            }),
        ...(read.parent === undefined ? {} : { parent: yield* relatedTo(read.parent) }),
        ...(read.relations === undefined || read.relations.length === 0
          ? {}
          : {
              links: yield* Effect.forEach(read.relations, ({ how, issue: other }) =>
                Effect.map(relatedTo(other), (related) => ({ how, ...related })),
              ),
            }),
        text: read.body,
        conversation: read.entries.map(said),
        ...moreOf(read.entries),
      } satisfies IssueRead;
    }),
  };
});
