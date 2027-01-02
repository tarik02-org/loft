import type * as Thread from "@loft/domain/Thread";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Random from "effect/Random";

import { KnownSecrets } from "../secrets/KnownSecrets.ts";
import { ThreadEvents } from "../threads/ThreadEvents.ts";
import { GoingCalls } from "./GoingCalls.ts";
import { isMeant, LONGEST_SHOWN, outputUntilNow } from "./heldCall.ts";
import type { HeldCall } from "./heldCall.ts";
import { LiveThreads, NOTHING_LIVE } from "./LiveThreads.ts";
import type { ToldLive } from "./LiveThreads.ts";
import { makeRunCounts } from "./runCounts.ts";

/** Most agents start within this, and nobody has to read that they do. In milliseconds. */
const A_MOMENT = 2000;

const printed = (one: HeldCall, hide: (text: string) => string) => {
  if (!one.colors) {
    return { output: outputUntilNow(one) };
  }
  const unfinished = one.unfinished();
  const text = Excerpt.clipEnd(one.output + unfinished, LONGEST_SHOWN);
  const output = hide(text);
  const from = one.printedInAll + unfinished.length - text.length;
  return output.length === text.length ? { output, ...one.colors(from) } : { output };
};

const asLive = (one: HeldCall, hide: (text: string) => string): Thread.Live["tools"][number] => {
  const { callId, name, calls, silences } = one;
  const all = [...silences.values()]
    .filter((silence) => !isMeant(one, silence))
    .toSorted((before, after) => before.since - after.since);
  // Of a script, what a person can do something about comes first.
  const silent = all.find(({ isInteractive }) => isInteractive) ?? all[0];
  return {
    callId,
    name,
    ...printed(one, hide),
    calls: calls(),
    ...(one.callLink === undefined ? {} : { callLink: one.callLink }),
    isLeft: true,
    ...(silent === undefined ? {} : { silence: { since: silent.since, isInteractive: silent.isInteractive } }),
  };
};

export const makeLiveThreads = Effect.fn("makeLiveThreads")(function* () {
  const events = yield* ThreadEvents;
  const going = yield* GoingCalls;
  const { forAgent } = yield* KnownSecrets;
  /** What threads' agents last told of, without the calls that they went on without. */
  const lives = new Map<Thread.ThreadId, ToldLive>();
  const waits = new Map<Thread.ThreadId, { retry: NonNullable<Thread.Live["retry"]>; skip: Deferred.Deferred<void> }>();
  const atWork = new Set<Thread.ThreadId>();
  /** Those that are summed up because Loft asks for it, by why. */
  const summed = { message: makeRunCounts(), asked: makeRunCounts() };
  const summingSince = new Map<Thread.ThreadId, number>();
  const startingSince = new Map<Thread.ThreadId, number>();
  const scope = yield* Effect.scope;
  const show: (id: Thread.ThreadId) => Effect.Effect<void> = Effect.fnUntraced(function* (id) {
    const told: ToldLive = lives.get(id) ?? NOTHING_LIVE;
    const { tools, isSummingUp = false, isStarting = false, ...live } = told;
    const left = going.of(id).map((one) => asLive(one, forAgent));
    const running = going.awaited(id);
    const others = tools
      .filter(({ callId }) => !left.some((one) => one.callId === callId))
      .map((tool) => {
        const held = running.find((one) => one.callId === tool.callId);
        if (held?.colors) {
          return Object.assign({}, tool, printed(held, forAgent));
        }
        return held?.callLink === undefined ? tool : Object.assign({}, tool, { callLink: held.callLink });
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
    const retry = waits.get(id)?.retry;
    const starting = startingSince.get(id);
    const since = summingSince.get(id);
    yield* events.publish({
      _tag: "Live",
      threadId: id,
      live: {
        ...live,
        ...(retry === undefined ? {} : { retry }),
        tools: [...others, ...left],
        ...(since === undefined ? {} : { summingUpSince: since }),
        ...(starting === undefined || now - starting < A_MOMENT ? {} : { startingSince: starting }),
      },
    });
  });

  const told: LiveThreads["Service"]["told"] = Effect.fnUntraced(function* (id, live) {
    lives.set(id, live);
    yield* show(id);
  });

  const waitToRetry: LiveThreads["Service"]["waitToRetry"] = Effect.fnUntraced(function* (id, delay) {
    const skip = yield* Deferred.make<void>();
    const retry = { id: String(yield* Random.nextInt), until: (yield* Clock.currentTimeMillis) + delay };
    waits.set(id, { retry, skip });
    yield* Effect.andThen(show(id), Deferred.await(skip).pipe(Effect.timeoutOption(delay))).pipe(
      Effect.ensuring(
        Effect.suspend(() => {
          if (waits.get(id)?.skip !== skip) {
            return Effect.void;
          }
          waits.delete(id);
          return show(id);
        }),
      ),
    );
  });

  const retryNow: LiveThreads["Service"]["retryNow"] = Effect.fn("LiveThreads.retryNow")((id, wait) =>
    Effect.suspend(() => {
      const current = waits.get(id);
      return current?.retry.id === wait ? Effect.asVoid(Deferred.succeed(current.skip, undefined)) : Effect.void;
    }),
  );

  const works: LiveThreads["Service"]["works"] = Effect.fnUntraced(function* (id, isAtWork) {
    return yield* Effect.suspend(() => {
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
    });
  });

  const summingUp: LiveThreads["Service"]["summingUp"] = (id, why) => (summary) =>
    Effect.andThen(show(id), summary).pipe(
      summed[why].during(id),
      // The summary first, which takes the place of what says that it is made.
      Effect.ensuring(Effect.andThen(events.publish({ _tag: "Stored", threadId: id }), show(id))),
    );

  const forget: LiveThreads["Service"]["forget"] = (id) => {
    lives.delete(id);
  };

  return LiveThreads.of({ show, told, waitToRetry, retryNow, works, summingUp, forget });
});

export const LiveThreadsLive = Layer.effect(LiveThreads, makeLiveThreads());
