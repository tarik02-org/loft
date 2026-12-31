import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { saveSettings } from "../saidSettings.ts";
import { LoftTest } from "./loftTest.ts";

/** Loft, where machines of one test are not in the way of the next. */
export const LoftWithMachines = LoftTest().pipe(
  Layer.tap((loft) => Effect.provideContext(saveSettings({ machines: { atOnce: 100 } }), loft)),
);
