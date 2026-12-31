import type { RowBroken } from "@loft/database/Store";
import { makeDueRows } from "@loft/database/dueRows";
import { isStillWanted, nextRun } from "../Automation.ts";
import type { AutomationId, Comes, Run } from "../Automation.ts";
import * as Effect from "effect/Effect";
import type * as SqlError from "effect/sql/SqlError";

import { AutomationStore } from "./AutomationStore.ts";
import type { StoredAutomation } from "./AutomationStore.ts";
import type { Turn } from "./looking.ts";
import type { Pausing } from "./pausing.ts";
import type { Performing } from "./performing.ts";

/** One that cannot be read any more is left out of the next round. */
const leavingOutBroken = <A>(effect: Effect.Effect<A, SqlError.SqlError | RowBroken>) =>
  Effect.catchTag(effect, "RowBroken", () => Effect.undefined);

const looks = <One extends Pick<StoredAutomation, "trigger">>(one: One): one is One & { readonly trigger: Comes } =>
  one.trigger._tag === "Comes";

/** Runs what is due, one after another. Of those that look at something it is only their turn. One that is paused only counts. */
export const makeRounds = Effect.fn("makeRounds")(function* (
  { note, waitingIn, perform, isPlaced }: Performing,
  { passes }: Pick<Pausing, "passes">,
) {
  const store = yield* AutomationStore;

  /** Another process may do the same: who has the row runs it, and the other finds it done. */
  const takeDue = Effect.fnUntraced(function* (id: AutomationId, now: number) {
    const automation = (yield* store.lockFree(id)) ? yield* store.get(id) : undefined;
    const nextAt = automation?.nextAt ?? null;
    return automation === undefined || nextAt === null || nextAt > now ? undefined : { ...automation, nextAt };
  });

  const runDue = Effect.fnUntraced(function* (
    id: AutomationId,
    now: number,
  ): Effect.fn.Return<Run | Turn | undefined, SqlError.SqlError | RowBroken> {
    const automation = yield* takeDue(id, now);
    if (automation === undefined) {
      return undefined;
    }
    const { trigger, destination, prompt, nextAt: due } = automation;
    const key = `at:${due}`;
    const next = nextRun(trigger, now, due);
    yield* store.setNext(id, next);
    if (!(yield* isPlaced(automation))) {
      return undefined;
    }
    // What comes into something meanwhile is counted once it is looked at again.
    if (yield* passes(automation, due, looks(automation) ? 0 : 1)) {
      return undefined;
    }
    if (looks(automation)) {
      return { automation, nextAt: next };
    }
    if (!isStillWanted(trigger, now)) {
      yield* note(id, key, { state: "Skipped", detail: "Loft was off at that time" });
      return undefined;
    }
    if (destination._tag === "Thread" && (yield* waitingIn(id, destination.threadId)) > 0) {
      yield* note(id, key, { state: "Skipped", detail: "The thread had not read the last message yet" });
      return undefined;
    }
    return yield* perform(automation, key, { text: prompt });
  });

  const passOver = Effect.fnUntraced(function* (id: AutomationId, now: number) {
    const automation = yield* takeDue(id, now);
    if (automation !== undefined) {
      const { trigger, nextAt } = automation;
      yield* note(id, `at:${nextAt}`, { state: "Failed", detail: "Loft broke. Its log says why." });
      yield* store.setNext(id, nextRun(trigger, now, nextAt));
    }
  });

  return yield* makeDueRows({
    due: store.due,
    nextAfter: store.nextAfter,
    run: (id: AutomationId, now) => leavingOutBroken(runDue(id, now)),
    passOver: (id, now) => leavingOutBroken(passOver(id, now)),
    broken: { message: "An automation broke", fieldsOf: (id) => ({ automationId: id }) },
  });
});
