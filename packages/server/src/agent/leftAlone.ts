import { ask, rows, uuid } from "@loft/database/Store";
import { query } from "@loft/database/statements";
import type * as Thread from "@loft/domain/Thread";
import { draftAt } from "@loft/plugin/host/viewValues";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { pending, ThreadInbox } from "../history/ThreadInbox.ts";
import { canWake } from "../history/throttled.ts";
import { Threads } from "../threads/Threads.ts";
import { GoingCalls } from "./GoingCalls.ts";

const asFound = rows(Schema.Struct({ found: Schema.Boolean }));

/** For what is done with a thread while nobody does anything in it. */
export const makeLeftAlone = Effect.fn("makeLeftAlone")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const going = yield* GoingCalls;
  const threads = yield* Threads;
  const inbox = yield* ThreadInbox;

  const isWrittenIn = (thread: Pick<Thread.Thread, "id" | "projectId">) => {
    const { tab, key } = draftAt(`thread ${thread.id}`);
    return Effect.map(
      sql`
        SELECT EXISTS (
          SELECT 1 FROM views WHERE project_id = ${uuid(thread.projectId)} AND tab = ${tab} AND key = ${key}
        ) AS found
      `.pipe(asFound, query),
      ([row]) => row?.found === true,
    );
  };

  /** Whether its agent rests, and nothing there waits for the person or goes on. */
  const isAtRest = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    const thread = yield* threads.get(id);
    return (
      thread.state === "idle" &&
      thread.closedAt === null &&
      thread.leftCalls === undefined &&
      !going.hasSome(id) &&
      (yield* ask(inbox.questions(id))).length === 0 &&
      !(yield* pending(inbox, id)).some(({ message }) => canWake(message))
    );
  });

  return {
    isAtRest,
    /** The same, and the person does not write in it. */
    isLeftAlone: Effect.fnUntraced(function* (id: Thread.ThreadId) {
      return (yield* isAtRest(id)) && !(yield* isWrittenIn(yield* threads.meta(id)));
    }),
  };
});
