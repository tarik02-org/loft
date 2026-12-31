import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";

import { makeLiveness } from "./Liveness.ts";

const NAMES = { up: ["Socket", "Connected"], heard: "Last event" } as const;
const connected = (since: number) => ({ name: "Socket", value: { _tag: "Text", text: "Connected", since } });
const lastEvent = (at: number) => ({ name: "Last event", value: { _tag: "Time", at, what: null, until: null } });
const trouble = (what: string, at: number, until: number | null) => ({
  name: "Last trouble",
  value: { _tag: "Time", at, what, until },
});

it.effect("knows since when something answers, and how long the last trouble took", () =>
  Effect.gen(function* () {
    const liveness = makeLiveness<string>(Effect.void);
    yield* TestClock.adjust("1 second");
    yield* liveness.up("acme");
    yield* TestClock.adjust("1 second");
    // A new connection in the place of one that still worked is no break.
    yield* liveness.up("acme");
    yield* liveness.heard("acme");
    expect(liveness.factsOf("acme", NAMES)).toEqual([connected(1000), lastEvent(2000)]);

    yield* TestClock.adjust("1 second");
    yield* liveness.down("acme", "Connection lost");
    yield* TestClock.adjust("1 second");
    yield* liveness.down("acme", "Slack cannot be reached");
    expect(liveness.factsOf("acme", NAMES)).toEqual([lastEvent(2000), trouble("Slack cannot be reached", 3000, null)]);

    yield* TestClock.adjust("3 seconds");
    yield* liveness.heard("acme");
    yield* TestClock.adjust("1 second");
    yield* liveness.heard("acme");
    expect(liveness.factsOf("acme", NAMES)).toEqual([
      connected(7000),
      lastEvent(8000),
      trouble("Slack cannot be reached", 3000, 7000),
    ]);
  }),
);

it.effect("keeps each by itself, and nothing of one that is not here any more", () =>
  Effect.gen(function* () {
    let changes = 0;
    const liveness = makeLiveness<string>(
      Effect.sync(() => {
        changes += 1;
      }),
    );
    yield* liveness.down("acme", "Gone");
    yield* liveness.heard("harbour");
    expect([liveness.isUp("acme"), liveness.isUp("harbour")]).toEqual([false, true]);
    yield* liveness.forget("acme");
    expect([liveness.isKnown("acme"), liveness.isKnown("harbour")]).toEqual([false, true]);
    expect(liveness.factsOf("acme", NAMES)).toEqual([]);
    expect(changes).toBe(3);
  }),
);
