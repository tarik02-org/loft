import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { acquire } from "./NodeOwnerFence.ts";

it.live.skipIf(process.platform !== "linux")(
  "cannot take the runtime from a paused owner until it has closed its services",
  () =>
    Effect.gen(function* () {
      const path = `\0loft-test-${crypto.randomUUID()}`;
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* acquire(path);
          expect(yield* Effect.isFailure(acquire(path))).toBe(true);
        }),
      );
      yield* acquire(path);
    }),
);
