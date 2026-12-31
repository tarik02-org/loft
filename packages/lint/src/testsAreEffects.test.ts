import { testsAreEffects } from "./testsAreEffects.ts";
import { holds } from "./testing/holds.ts";

holds("tests-are-effects", testsAreEffects, {
  taken: [
    ["packages/server/test/a.test.ts", 'it.effect("a", () => Effect.void);'],
    ["plugins/pi/test/a.test.ts", "Effect.runPromiseWith(services);"],
    ["packages/domain/src/testing/a.ts", "Effect.runPromise(effect);"],
  ],
  refused: [
    ["packages/server/test/a.test.ts", "effect.pipe(Effect.runPromise);"],
    ["packages/server/src/a.test.ts", "Effect.runPromiseExit(effect);"],
  ],
});
