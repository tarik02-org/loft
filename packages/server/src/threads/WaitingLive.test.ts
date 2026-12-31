import { ThreadId } from "@loft/domain/Thread";
import type { KnownWaits } from "@loft/domain/WaitsFor";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { WaitingStore } from "./WaitingStore.ts";
import { makeWaiting } from "./WaitingLive.ts";

const [asker, other] = [ThreadId.make("asker"), ThreadId.make("other")];
const OWED = { _tag: "Thread", threadId: other, name: "Tides", since: 1 } as const;
const COME = { _tag: "Messages", name: "1 message", since: 2, count: 1 } as const;

it.effect("finds the answer that comes from another thread just as it looks", () =>
  Effect.gen(function* () {
    let now: ReadonlyArray<KnownWaits> = [
      { id: asker, isWorking: true, own: [], owed: [OWED] },
      { id: other, isWorking: true, own: [], owed: [] },
    ];
    const known = (ids: ReadonlyArray<ThreadId>) =>
      Effect.sync(() => {
        const found = now.filter(({ id }) => ids.includes(id));
        // It answers, and rests for good.
        now = [
          { id: asker, isWorking: true, own: [COME], owed: [] },
          { id: other, isWorking: false, own: [], owed: [] },
        ];
        return found;
      });
    const waiting = yield* makeWaiting().pipe(
      Effect.provideService(WaitingStore, WaitingStore.of({ known, goingOn: known })),
    );
    expect(yield* waiting.of(asker)).toEqual([COME]);
  }),
);
