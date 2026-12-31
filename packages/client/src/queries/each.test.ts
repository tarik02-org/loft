import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { changeEach } from "#/queries/each.ts";

it.effect("changes all others where one is refused, and says so then", () =>
  Effect.gen(function* () {
    const changed: Array<string> = [];
    const refused = yield* changeEach(["tides", "piers", "buoys"], (id) =>
      id === "tides"
        ? Effect.fail("No")
        : Effect.andThen(
            Effect.yieldNow,
            Effect.sync(() => changed.push(id)),
          ),
    ).pipe(Effect.flip);
    expect({ refused, changed }).toEqual({ refused: "No", changed: ["piers", "buoys"] });
  }),
);
