import { runsByName } from "./runsByName.ts";
import { holds } from "./testing/holds.ts";

const PAGE = "packages/web/src/components/a.tsx";

holds("runs-by-name", runsByName, {
  taken: [
    [PAGE, "useFork(() => watch, []);"],
    [PAGE, "runtime.runFork(watch);"],
    ["packages/desktop/pages/a.tsx", "runtime.runPromise(ask);"],
    ["packages/desktop/src/main.ts", "Effect.runFork(a);"],
    ["packages/client/src/connection/rpc.ts", "Effect.runSync(make);"],
    ["packages/client/src/a.test.ts", "Effect.runPromise(a);"],
    ["packages/server/src/a.ts", "Effect.runFork(a);"],
  ],
  refused: [
    [PAGE, "Effect.runFork(watch);"],
    [PAGE, "a.pipe(Effect.runPromise);"],
    ["packages/desktop/pages/a.tsx", "Effect.runCallback(wait);"],
    ["packages/desktop/pages/main.tsx", "a.pipe(Effect.runFork);"],
    ["packages/client/src/a.ts", "Effect.runSync(here);"],
    ["packages/ui/src/a.ts", "Effect.runCallback(wait);"],
  ],
});
