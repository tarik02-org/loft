import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { Rejected } from "@loft/domain/error";
import type { SplitPreview } from "@loft/domain/SplitPreview";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

import { AgentRunner } from "../agent/AgentRunner.ts";
import { Attachments } from "../files/Attachments.ts";
import { WorkspaceFiles } from "../files/WorkspaceFiles.ts";
import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { Projects } from "../projects/Projects.ts";
import { makeSplitRows } from "../projects/splitRows.ts";
import { Threads } from "../threads/Threads.ts";

/** What there is to know of a thread that is to be a project of its own, with the subagents that go along. */
const look = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const rows = yield* makeSplitRows();
  const { parent, projectId: from } = yield* (yield* Threads).meta(id);
  const { hasOthers, ...found } = yield* ask(rows.about(id, from));
  const moved = yield* ask(rows.hold(id));
  const pausesRunning = moved.some(({ state }) => state === "running");

  const why = (): string | null => {
    if (parent !== null) {
      return "A subagent stays in the project of the thread it works for.";
    }
    if (!hasOthers) {
      return "This thread is alone in its project, so it's a project of its own already.";
    }
    return null;
  };

  return { from, threadIds: moved.map((one) => one.id), problem: why(), pausesRunning, ...found };
});

/** The same, if nothing is in the way. */
const lookToSplit = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const { from, threadIds, problem } = yield* look(id);
  return problem === null ? { from, threadIds } : yield* new Rejected({ reason: { _tag: "InUse" }, detail: problem });
});

/** What it would mean to make a thread a project of its own. Nothing is done. */
export const previewProject = Effect.fn("previewProject")(function* (id: Thread.ThreadId) {
  const { problem, pausesRunning, files, sandboxes, hasGuests } = yield* look(id);
  return { problem, pausesRunning, files, sandboxes, hasGuests } satisfies SplitPreview;
});

/**
 * Makes a thread a project of its own, inside the one that it is in, with all that hangs on it: all of it or nothing. What
 * is passed down holds as before, and what is not is copied: `docs/internals/projects.md`.
 */
export const makeProject = Effect.fn("makeProject")(function* (id: Thread.ThreadId, newId?: string) {
  const projects = yield* Projects;
  const files = yield* WorkspaceFiles;
  const attachments = yield* Attachments;
  const splits = (yield* PluginRegistry).splits;
  const rows = yield* makeSplitRows();
  const atomically = yield* makeAtomically();

  const closed = new Set((yield* lookToSplit(id)).threadIds);
  const split = Effect.gen(function* () {
    const { projectId: parentId } = yield* (yield* Threads).meta(id);
    // First, as whoever changes the tree does so alone until the transaction ends.
    const { id: to } = yield* projects.make({ parentId, settings: {} }, newId);
    const { from, threadIds } = yield* lookToSplit(id);

    if (threadIds.some((one) => !closed.has(one))) {
      return yield* new Rejected({ reason: { _tag: "InUse" }, detail: "A subagent started meanwhile. Try again." });
    }

    yield* ask(rows.split({ from, to, threadIds }));
    yield* files.copyAll(from, to);
    yield* attachments.share(from, to);
    yield* projects.followTitle(to);
    yield* projects.followTitle(from);
    yield* splits.tell({ from, to, threadIds });
    return yield* projects.get(to);
  }).pipe(atomically, orDieAway);

  return yield* (yield* AgentRunner).whileClosed([...closed], split);
});
