import { TokenId } from "@loft/domain/Auth";
import type { Limits } from "@loft/domain/Auth";
import { ProjectId } from "@loft/domain/Project";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { AccessLimits } from "../../../src/auth/AccessLimits.ts";

/** Accesses from outside, wherever they are kept. */
export class AccessGround extends Context.Service<
  AccessGround,
  {
    readonly access: (limits: Limits | null) => Effect.Effect<TokenId>;
    readonly change: (id: TokenId, limits: Limits) => Effect.Effect<void>;
    readonly remove: (id: TokenId) => Effect.Effect<void>;
    readonly turn: (id: TokenId, limits: Limits, isOff: boolean) => Effect.Effect<void>;
    /** Has its time be over. */
    readonly end: (id: TokenId) => Effect.Effect<void>;
  }
>()("@loft/server/test/AccessGround") {}

export const READS: Limits = [{ level: "read", reach: { _tag: "Everywhere" } }];
const WORKS: Limits = [
  { level: "work", reach: { _tag: "Projects", projectIds: [ProjectId.make("5b0c0000-0000-4000-8000-000000000001")] } },
];

/** What `AccessLimits` promises, of whichever kind it is. */
export const accessLimitsContract = (which: Layer.Layer<AccessGround | AccessLimits, unknown>) => {
  layer(which)("the limits of accesses", (it) => {
    it.effect("are those of each access, in the order that was asked, and none for one without limits", () =>
      Effect.gen(function* () {
        const [ground, limits] = [yield* AccessGround, yield* AccessLimits];
        const [reads, works, free] = [
          yield* ground.access(READS),
          yield* ground.access(WORKS),
          yield* ground.access(null),
        ];
        expect(yield* limits.of([free, works, reads, works])).toEqual([null, WORKS, READS, WORKS]);
        expect(yield* limits.of([])).toEqual([]);
      }),
    );

    it.effect("are those that it has now, and reach nothing once it is gone or over", () =>
      Effect.gen(function* () {
        const [ground, limits] = [yield* AccessGround, yield* AccessLimits];
        const changed = yield* ground.access(WORKS);
        yield* ground.change(changed, READS);
        const gone = yield* ground.access(READS);
        yield* ground.remove(gone);
        const over = [yield* ground.access(READS), yield* ground.access(null)];
        yield* Effect.forEach(over, ground.end);
        const never = TokenId.make(crypto.randomUUID());
        expect(yield* limits.of([changed, gone, ...over, never])).toEqual([READS, [], [], [], []]);
      }),
    );

    it.effect("reach nothing while it is turned off, and are what they were after that", () =>
      Effect.gen(function* () {
        const [ground, limits] = [yield* AccessGround, yield* AccessLimits];
        const [turned, other] = [yield* ground.access(WORKS), yield* ground.access(READS)];
        yield* ground.turn(turned, WORKS, true);
        expect(yield* limits.of([turned, other])).toEqual([[], READS]);
        yield* ground.turn(turned, WORKS, false);
        expect(yield* limits.of([turned, other])).toEqual([WORKS, READS]);
      }),
    );
  });
};
