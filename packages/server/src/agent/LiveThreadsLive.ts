import type * as Thread from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ThreadEvents } from "../threads/ThreadEvents.ts";
import { GoingCalls } from "./GoingCalls.ts";
import { isMeant, outputUntilNow } from "./heldCall.ts";
import type { HeldCall } from "./heldCall.ts";
import { LiveThreads, NOTHING_LIVE } from "./LiveThreads.ts";
import type { ToldLive } from "./LiveThreads.ts";
import { makeRunCounts } from "./runCounts.ts";

/** Most agents start within this, and nobody has to read that they do. In milliseconds. */
const A_MOMENT = 2000;

const asLive = (one: HeldCall): Thread.Live["tools"][number] => {
  const { callId, name, calls, silences } = one;
  const all = [...silences.values()]
    .filter((silence) => !isMeant(one, silence))
    .toSorted((before, after) => before.since - after.since);
  // Of a script, what a person can do something about comes first.
  const silent = all.find(({ isInteractive }) => isInteractive) ?? all[0];
  return {
    callId,
    name,
    output: outputUntilNow(one),
    calls: calls(),
    ...(one.callLink === undefined ? {} : { callLink: one.callLink }),
    isLeft: true,
    ...(silent === undefined ? {} : { silence: { since: silent.since, isInteractive: silent.isInteractive } }),
  };
};

export const makeLiveThreads = Effect.fn("makeLiveThreads")(function* () {
  const events = yield* ThreadEvents;
  const going = yield* GoingCalls;
  /** What threads' agents last told of, without the calls that they went on without. */
  const lives = new Map<Thread.ThreadId, ToldLive>();
  const atWork = new Set<Thread.ThreadId>();
  /** Those that are summed up because Loft asks for it, by why. */
  const summed = { message: makeRunCounts(), asked: makeRunCounts() };
  const summingSince = new Map<Thread.ThreadId, number>();
  const startingSince = new Map<Thread.ThreadId, number>();
  const scope = yield* Effect.scope;
  const show: (id: Thread.ThreadId) => Effect.Effect<void> = Effect.fnUntraced(function* (id) {
    const told: ToldLive = lives.get(id) ?? NOTHING_LIVE;
    const { tools, isSummingUp = false, isStarting = false, ...live } = told;
    const left = going.of(id).map(asLive);
    const running = going.awaited(id);
    const others = tools
      .filter(({ callId }) => !left.some((one) => one.callId === callId))
      .map((tool) => {
        const link = running.find((one) => one.callId === tool.callId)?.callLink;
        return link === undefined ? tool : Object.assign({}, tool, { callLink: link });
      });
    if (!isSummingUp && !summed.message.has(id) && (atWork.has(id) || !summed.asked.has(id))) {
      summingSince.delete(id);
    } else if (!summingSince.has(id)) {
      summingSince.set(id, yield* Clock.currentTimeMillis);
    }
    const now = yield* Clock.currentTimeMillis;
    if (!isStarting) {
      startingSince.delete(id);
    } else if (!startingSince.has(id)) {
      startingSince.set(id, now);
      yield* Effect.forkIn(
        Effect.andThen(
          Effect.sleep(A_MOMENT),
          Effect.suspend(() => show(id)),
        ),
        scope,
      );
    }
    const starting = startingSince.get(id);
    const since = summingSince.get(id);
    yield* events.publish({
      _tag: "Live",
      threadId: id,
      live: {
        ...live,
        tools: [...others, ...left],
        ...(since === undefined ? {} : { summingUpSince: since }),
        ...(starting === undefined || now - starting < A_MOMENT ? {} : { startingSince: starting }),
      },
    });
  });

  return LiveThreads.of({
    show,
    told: (id, live) => {
      lives.set(id, live);
      return show(id);
    },
    works: (id, isAtWork) =>
      Effect.suspend(() => {
        if (isAtWork) {
          atWork.add(id);
        } else {
          atWork.delete(id);
          // An agent at rest waits for nothing, also if its engine broke before it could say so.
          lives.delete(id);
        }
        // Calls go on also while the agent rests.
        const isToShow =
          startingSince.has(id) || summingSince.has(id) || summed.asked.has(id) || (!isAtWork && going.hasSome(id));
        return isToShow ? show(id) : Effect.void;
      }),
    summingUp: (id, why) => (summary) =>
      Effect.andThen(show(id), summary).pipe(
        summed[why].during(id),
        // The summary first, which takes the place of what says that it is made.
        Effect.ensuring(Effect.andThen(events.publish({ _tag: "Stored", threadId: id }), show(id))),
      ),
    forget: (id) => {
      lives.delete(id);
    },
  });
});

export const LiveThreadsLive = Layer.effect(LiveThreads, makeLiveThreads());
