import { makeDueRows } from "@loft/database/dueRows";
import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { Rejected } from "@loft/domain/error";
import * as Thread from "@loft/domain/Thread";
import type { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";
import * as Layer from "effect/Layer";

import { History } from "../history/History.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { ThreadStoreLive } from "../history/ThreadStoreLive.ts";
import { Projects } from "../projects/Projects.ts";
import { Resumes } from "./Resumes.ts";
import type { Resumed } from "./Resumes.ts";
import { Threads } from "./Threads.ts";

/** Clocks differ, and a provider that is asked too early says no again. */
const AFTER_RESET_MS = 60_000;
/** Who asked for it in the evening wants it in the morning, though the server was off at night. Later it would surprise. */
const LATEST_MS = 12 * 3_600_000;
/** What the last run may have ended with, or what came after it. All else are notes, such as another chosen model. */
const TELLING = [...Thread.MESSAGE_KINDS, "Assistant", "Failure"] as const;

export const makeResumes = Effect.fn("makeResumes")(function* () {
  const store = yield* ThreadStore;
  const threads = yield* Threads;
  const history = yield* History;
  const projects = yield* Projects;
  const transaction = flow(yield* makeAtomically(), orDieAway);

  /** The limit that the last run ended at. */
  const limitOf = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    const [last] = yield* history.itemsBefore(id, Number.MAX_SAFE_INTEGER, { kinds: TELLING, most: 1 });
    const content = last?.content;
    return content?._tag === "Assistant" || content?._tag === "Failure" ? content.limit : undefined;
  });

  /** Another process may do the same: who has the row takes the time away, and the other finds none. */
  const resume = Effect.fnUntraced(function* (id: Thread.ThreadId, now: number) {
    const due = yield* store.dueSince(id, now);
    if (due === undefined) {
      return undefined;
    }
    if (now - due > LATEST_MS) {
      yield* store.failResume(id);
      return undefined;
    }
    return yield* threads.goOn(id).pipe(
      Effect.andThen(threads.meta(id)),
      // Who snoozed it until then wants to see it work.
      Effect.flatMap(({ projectId }) => projects.reopen(projectId)),
      Effect.as(id),
      Effect.catchTag(["NotFound", "Rejected"], (error) =>
        Effect.gen(function* () {
          yield* Effect.logWarning("A thread did not go on after a limit", { threadId: id, error });
          yield* ask(store.failResume(id));
          return undefined;
        }),
      ),
    );
  });
  const { look, stir, work } = yield* makeDueRows({
    due: store.due,
    nextAfter: store.nextResume,
    run: resume,
    passOver: store.failResume,
    broken: { message: "Going on after a limit broke", fieldsOf: (id) => ({ threadId: id }) },
  });

  const cancel = Effect.fnUntraced(function* (id: ThreadId) {
    return yield* ask(store.cancelResume(id));
  });

  const set = Effect.fn("Resumes.set")(
    function* (id: ThreadId) {
      yield* ask(store.takePositions(id, 0));
      const { parent, state } = yield* threads.meta(id);
      if (parent !== null) {
        return yield* new Rejected({
          reason: { _tag: "Invalid" },
          detail: "This subagent has already given its answer. Continue with the agent that started it.",
        });
      }
      const limit = state === "failed" ? yield* limitOf(id) : undefined;
      if (limit === undefined) {
        return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: "The last run didn't stop at a limit." });
      }
      if (limit.resetsAt <= (yield* Clock.currentTimeMillis)) {
        return yield* new Rejected({
          reason: { _tag: "Invalid" },
          detail: "The limit is reset already. Resume it now.",
        });
      }
      yield* ask(store.setResume(id, limit.resetsAt + AFTER_RESET_MS));
      return undefined;
    },
    transaction,
    Effect.tap(stir),
  );

  const due = Effect.map(
    look(() => Effect.void),
    ({ done, next = null }): Resumed => ({ ids: done, next }),
  ).pipe(Effect.withSpan("Resumes.due"));

  return Resumes.of({ cancel, set, due, work });
});

export const ResumesLive = Layer.effect(Resumes, makeResumes()).pipe(Layer.provide(ThreadStoreLive));
