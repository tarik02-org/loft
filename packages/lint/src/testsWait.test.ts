import { testsWait } from "./testsWait.ts";
import { holds } from "./testing/holds.ts";

holds("tests-wait", testsWait, {
  taken: [
    ["packages/server/test/a.test.ts", 'effect.pipe(Effect.timeoutOption("1 second"));'],
    ["packages/server/src/a.ts", 'effect.pipe(Effect.timeout("1 second"));'],
    ["packages/server/src/a.ts", 'Effect.sleep("1 second");'],
    ["packages/engine/src/testing/a.ts", "Effect.sleep(wordTime);"],
  ],
  refused: [
    ["packages/server/test/a.test.ts", 'Effect.sleep("1 second");'],
    ["packages/client/src/views/a.test.ts", "effect.pipe(Effect.andThen(Effect.sleep(50)));"],
    ["packages/server/test/support/kits/a.ts", "Effect.sleep(PAUSE);"],
    ["packages/server/test/a.test.ts", 'effect.pipe(Effect.timeout("1 second"));'],
    ["packages/domain/src/testing/a.ts", 'Effect.timeout(effect, "1 second");'],
  ],
});
