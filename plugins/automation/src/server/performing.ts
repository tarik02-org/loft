import { makeAtomically, orDieAway } from "@loft/database/Store";
import { mustBeThere } from "@loft/database/statements";
import type { AttachmentId } from "@loft/domain/Attachment";
import type { ThreadId } from "@loft/domain/Thread";
import type { Rejected } from "@loft/domain/error";
import { Projects } from "@loft/plugin/server/Projects";
import { Work } from "@loft/plugin/server/Work";
import type { Asking } from "@loft/plugin/server/Work";
import * as Effect from "effect/Effect";
import type * as Result from "effect/Result";
import * as SqlClient from "effect/sql/SqlClient";

import type { AutomationId } from "../Automation.ts";
import { AutomationStore } from "./AutomationStore.ts";
import type { NewRun, StoredAutomation } from "./AutomationStore.ts";
import { delivered } from "./deliveries.ts";

export interface Message extends Pick<Asking, "text" | "request"> {
  /** Stored before the transaction that sends it, or why it was not. */
  readonly file?: Result.Result<AttachmentId, Rejected>;
}

/** What it is to run an automation, whatever for. */
export const makePerforming = Effect.fn("makePerforming")(function* () {
  const store = yield* AutomationStore;
  const work = yield* Work;
  const projects = yield* Projects;
  const sql = yield* SqlClient.SqlClient;
  const atomically = yield* makeAtomically();

  /** Writes down that it ran for `key`, or did not; nothing if it has been written before. Within a transaction. */
  const note = Effect.fnUntraced(function* (id: AutomationId, key: string, run: NewRun) {
    if (yield* store.addRun(id, key, run)) {
      yield* sql.afterCommit(delivered(run.state));
    }
  });

  /** Sends the message, to a thread that is there or a new one. */
  const send = Effect.fnUntraced(function* (
    { id, projectId, title, destination, standing, madeBy }: StoredAutomation,
    key: string,
    { file, ...said }: Message,
  ) {
    const attachmentIds = file === undefined ? [] : [yield* Effect.fromResult(file)];
    const asking = { ...said, standing, attachmentIds, ...(madeBy === null ? { isPersons: true as const } : {}) };
    if (destination._tag === "Thread") {
      const { threadId } = destination;
      yield* work.send(threadId, `${id}:${key}`, asking);
      return threadId;
    }
    const { model, effort, level } = destination;
    const place =
      destination._tag === "NewThread"
        ? { projectId }
        : { parentId: projectId, environmentIds: destination.environmentIds };
    return yield* work.begin({ title, place, model, effort, level, asking });
  });

  return {
    note,
    /** Whether its project is there. One that was deleted can be restored for a while, and until then nothing runs. */
    isPlaced: ({ projectId }: Pick<StoredAutomation, "projectId">) =>
      Effect.map(projects.list, (all) => all.some(({ id }) => id === projectId)),
    /** How many messages of an automation the thread has not read yet. */
    waitingIn: (id: AutomationId, threadId: ThreadId) => work.waiting(threadId, `${id}:`),
    /**
     * Runs it for `key` and writes that down, all or nothing. What a person can do something about, such as a model that
     * is turned off, is a run that failed. Within a transaction.
     */
    perform: Effect.fnUntraced(function* (automation: StoredAutomation, key: string, message: Message) {
      const { id } = automation;
      const sent = yield* send(automation, key, message).pipe(
        // Of its own, so that a new thread is not left behind by what failed after it.
        atomically,
        orDieAway,
        Effect.map((threadId): NewRun => ({ state: "Started", threadId })),
        Effect.catchTag(["NotFound", "Rejected"], (error) =>
          Effect.as(Effect.logWarning("An automation did not run", { automationId: id, error }), {
            state: "Failed" as const,
            detail: error.message,
          }),
        ),
      );
      yield* note(id, key, sent);
      return yield* Effect.flatMap(store.run(id, key), mustBeThere("run"));
    }),
  };
});
export type Performing = Effect.Success<ReturnType<typeof makePerforming>>;
