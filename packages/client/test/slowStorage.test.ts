import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";

import { kindOf } from "#/connection/kept.ts";
import { runIn } from "#/connection/place.ts";
import { placeOf, slowStorage } from "#/testing/place.ts";

const boats = kindOf("boats", Schema.String);

it.live(
  "has what is kept also where the page was too busy to hear of it, and waits for no storage that is silent",
  () =>
    Effect.gen(function* () {
      let isSilent = false;
      runIn(placeOf({ kept: slowStorage(() => isSilent) }));
      yield* boats.set("one", "Gull");
      const reading = yield* Effect.forkChild(boats.get("one"), { startImmediately: true });
      // As the scripts of the app are while they begin, on a slow device.
      yield* Clock.clockWith((clock) =>
        Effect.sync(() => {
          const from = clock.currentTimeMillisUnsafe();
          while (clock.currentTimeMillisUnsafe() - from < 1100) {
            // Nothing else goes on meanwhile.
          }
        }),
      );
      expect(yield* Fiber.join(reading)).toBe("Gull");

      isSilent = true;
      expect(yield* boats.get("one")).toBeUndefined();
    }),
);
