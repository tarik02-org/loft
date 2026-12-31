import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import { onEnded, onFailed } from "./ending.ts";

it.effect("undoes what failed or broke, and is done with what has an end, but not with what was interrupted", () =>
  Effect.gen(function* () {
    const said = Effect.fnUntraced(function* (effect: Effect.Effect<unknown, string>) {
      const all: Array<string> = [];
      const fiber = yield* effect.pipe(
        onFailed(() => all.push("undone")),
        onEnded(Effect.sync(() => all.push("ended"))),
        Effect.forkChild({ startImmediately: true }),
      );
      yield* Fiber.interrupt(fiber);
      return all;
    });
    expect({
      done: yield* said(Effect.void),
      failed: yield* said(Effect.fail("No")),
      broken: yield* said(Effect.die("Broken")),
      interrupted: yield* said(Effect.never),
    }).toEqual({ done: ["ended"], failed: ["undone", "ended"], broken: ["undone", "ended"], interrupted: [] });
  }),
);
