import { ask } from "@loft/database/Store";
import { kindOfWait, waitsWhile } from "@loft/domain/WaitsFor";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { AtWork } from "../projects/AtWork.ts";
import { OldThreadStore } from "./OldThreadStore.ts";
import { OldThreadStoreLive } from "./OldThreadStoreLive.ts";
import { Waiting } from "./Waiting.ts";

const SOON = Duration.toMillis("6 hours");

/** Where nobody knows when it comes, the work of its agent may be over at any moment, and what it only listens for not. */
export const comesSoon = (one: WaitsFor, now: number): boolean =>
  one.at === undefined ? kindOfWait(one) === "work" : one.at - now < SOON;

export const makeAtWork = Effect.fn("makeAtWork")(function* () {
  const threads = yield* OldThreadStore;
  const waiting = yield* Waiting;
  return AtWork.of({
    projects: Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const waits = yield* waiting.all;
      const busy = (yield* ask(threads.all)).filter(
        ({ id, isWorking, closedAt }) =>
          isWorking ||
          waitsWhile(waits.get(id) ?? [], { isPutAway: closedAt !== null }).some((one) => comesSoon(one, now)),
      );
      return new Set(busy.map(({ projectId }) => projectId));
    }).pipe(Effect.withSpan("AtWork.projects")),
  });
});

export const AtWorkLive = Layer.effect(AtWork, makeAtWork()).pipe(Layer.provide(OldThreadStoreLive));
