import { makeAtomically, orDieAway } from "@loft/database/Store";
import type { ProjectId } from "@loft/domain/Project";
import { Rejected } from "@loft/domain/error";
import * as JsonText from "@loft/utils/JsonText";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";

import { looksAtSame } from "../Automation.ts";
import type { Comes } from "../Automation.ts";
import { Sources } from "../contract/Sources.ts";
import type { Thing } from "../contract/Sources.ts";
import { AutomationStore } from "./AutomationStore.ts";
import type { StoredAutomation } from "./AutomationStore.ts";
import type { Pausing } from "./pausing.ts";
import type { Performing } from "./performing.ts";
import { MOST_WAITING, RUNS_PER_HOUR } from "./receiving.ts";

/** As many look at the same time: a source may take a while to answer. */
const AT_ONCE = 4;
/** Before what a run for something that came in is for. */
const CAME = "came:";

/** An automation whose time to look has come. Only who has written its next time then may look. */
export interface Turn {
  readonly automation: StoredAutomation & { readonly trigger: Comes };
  readonly nextAt: number | null;
}

/** Runs automations for what comes into what their sources look at. */
export const makeLooking = Effect.fn("makeLooking")(function* (
  { perform, waitingIn }: Performing,
  { tellCame }: Pick<Pausing, "tellCame">,
) {
  const store = yield* AutomationStore;
  const sources = yield* Sources;
  const atomically = yield* makeAtomically();
  const places = yield* Semaphore.make(AT_ONCE);

  const sourceOf = Effect.fnUntraced(function* (id: string) {
    return (yield* sources.all).find((source) => source.id === id);
  });

  const look = Effect.fn("Automations.look")(function* (
    { source: id, wanted }: Pick<Comes, "source" | "wanted">,
    projectId: ProjectId,
  ) {
    const source = yield* sourceOf(id);
    if (source === undefined) {
      return yield* new Rejected({
        reason: { _tag: "TurnedOff" },
        detail: "The plugin that looks at this does not run",
      });
    }
    return { cause: source.cause, things: yield* source.look(wanted, projectId) };
  });

  /** It is as it was when it began to look: nobody else looks for it, and it looks at the same. Within a transaction. */
  const locked = Effect.fnUntraced(function* ({ automation: { id, trigger }, nextAt }: Turn) {
    yield* store.lock(id);
    const now = yield* Effect.orDie(store.get(id));
    return now === undefined || !now.isOn || now.nextAt !== nextAt || !looksAtSame(now.trigger, trigger)
      ? undefined
      : now;
  });

  /** How many may run for it now. The others are not noted, so that the next look finds them. */
  const roomFor = Effect.fnUntraced(function* ({ id, destination }: StoredAutomation) {
    const left = RUNS_PER_HOUR - (yield* store.countLately(id, CAME));
    return destination._tag === "Thread"
      ? Math.min(left, MOST_WAITING - (yield* waitingIn(id, destination.threadId)))
      : left;
  });

  /** Runs it for what is new, and answers with the threads that have got something. */
  const takeIn = Effect.fnUntraced(function* (turn: Turn, cause: string, found: ReadonlyArray<Thing>) {
    const automation = yield* locked(turn);
    if (automation === undefined) {
      return [];
    }
    const { id, prompt, missed } = automation;
    const known = yield* store.things(id);
    const ids = new Set(found.map((thing) => thing.id));
    const lost = [...known.keys()].filter((thing) => !ids.has(thing));
    const isNew = (thing: Thing) => !known.has(thing.id);
    if (missed !== null) {
      yield* tellCame({ ...automation, missed }, cause, found.filter(isNew));
    }
    const news = found.filter(isNew).slice(0, missed === null ? Math.max(0, yield* roomFor(automation)) : undefined);
    const runs = yield* Effect.forEach(missed === null ? news : [], (thing) =>
      Effect.map(
        perform(automation, `${CAME}${turn.nextAt}:${thing.id}`, {
          text: prompt,
          request: { cause, headers: {}, body: JsonText.of(thing.about), isCut: false },
        }),
        ({ threadId }) => ({ thing, threadId }),
      ),
    );
    yield* store.noteLook(id, {
      there: [...[...known.keys()].filter((thing) => ids.has(thing)), ...news.map((thing) => thing.id)],
      // An index of a host may leave something out for a moment: it is gone only once two looks have not found it.
      missing: lost.filter((thing) => known.get(thing) === false),
      gone: lost.filter((thing) => known.get(thing) === true),
    });
    yield* store.setProblem(id, null);
    return runs;
  });

  return {
    look,
    describe: Effect.fnUntraced(function* ({ source: id, wanted }: Comes) {
      const source = yield* sourceOf(id);
      return source === undefined ? null : yield* source.describe(wanted);
    }),
    /** Has it look, outside of any transaction, as a source may take a while. */
    take: Effect.fn("Automations.take")(
      function* (turn: Turn) {
        const { automation } = turn;
        const looked = yield* Effect.result(look(automation.trigger, automation.projectId));
        if (looked._tag === "Failure") {
          const { detail } = looked.failure;
          yield* locked(turn).pipe(
            Effect.flatMap((now) => (now === undefined ? Effect.void : store.setProblem(now.id, detail))),
            atomically,
            orDieAway,
          );
          return;
        }
        const { cause, things } = looked.success;
        const runs = yield* takeIn(turn, cause, things).pipe(
          atomically,
          orDieAway,
          // What came in while it was paused is told at the next look then.
          Effect.catchTag(["NotFound", "Rejected"], (error) =>
            Effect.as(
              Effect.logWarning("A thread was not told what came in", { automationId: automation.id, error }),
              [],
            ),
          ),
        );
        yield* Effect.forEach(
          runs,
          ({ thing, threadId }) => (threadId === null ? Effect.void : thing.begun(threadId)),
          {
            discard: true,
          },
        );
      },
      (effect, { automation: { id } }) =>
        effect.pipe(
          // It looks again at its next time.
          Effect.catchDefect((defect) => Effect.logError("An automation could not look", { automationId: id, defect })),
          places.withPermits(1),
        ),
    ),
    /** Begins with what is there: only what comes in after that counts. Within a transaction. */
    begin: (id: StoredAutomation["id"], things: ReadonlyArray<Thing>) =>
      store.beginLooking(
        id,
        things.map((thing) => thing.id),
      ),
    count: (wanted: Pick<Comes, "source" | "wanted">, projectId: ProjectId) =>
      Effect.map(look(wanted, projectId), ({ things }) => things.length),
  };
});
