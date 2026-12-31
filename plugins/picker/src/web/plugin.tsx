import { Blocks } from "@loft/plugin/web/Blocks";
import { Commands } from "@loft/plugin/web/Commands";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ABOUT } from "../about.ts";
import { PICK } from "./picking.ts";
import { PickControl, Picker } from "./Picker.tsx";

/** With the usual 250, a page that is open for long forgets which files its code is in. */
const MOST_RESOURCES = 5000;

export const pickerWebPlugin = WebPlugin.make({
  ...ABOUT,
  layer: Layer.mergeAll(
    Layer.effectDiscard(
      Effect.sync(() => {
        performance.setResourceTimingBufferSize(MOST_RESOURCES);
      }),
    ),
    Commands.add({ command: PICK }),
    Blocks.add({ at: "app.open", body: Picker }, { at: "thread.controls", body: PickControl }),
  ),
});

export default pickerWebPlugin;
