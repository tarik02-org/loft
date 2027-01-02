import { Tools } from "@loft/plugin/server/Tools";
import * as Effect from "effect/Effect";

import { makeDifferences } from "./difference.ts";
import { makeApply } from "./tools/apply.ts";
import { makeChangingTools } from "./tools/changing.ts";
import { makeExec } from "./tools/exec.ts";
import { makeKit } from "./tools/kit.ts";
import { makeReadingTools } from "./tools/reading.ts";
import { makeWatchingTools } from "./tools/watching.ts";
import { Watches } from "./Watches.ts";

const makeTools = Effect.fn("makeTools")(function* () {
  const kit = yield* makeKit();
  const differences = yield* makeDifferences();
  const watches = yield* Watches;
  return {
    instructions:
      "Kubernetes clusters are the person's, and may be production: change there only what they asked. `kubernetes__clusters` names them, and `kubernetes__diagnose` says what is wrong. Don't look for `kubectl` or a kubeconfig.",
    tools: [
      ...makeReadingTools(kit),
      ...makeWatchingTools(kit, watches),
      makeApply(kit, differences),
      ...makeChangingTools(kit),
      makeExec(kit),
    ],
  };
});

/** What agents do with clusters. Where nobody says otherwise, the person is asked before anything changes. */
export const tools = Tools.addMade(makeTools());
