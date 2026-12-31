import { Tools } from "@loft/plugin/server/Tools";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { call } from "../plain.ts";

/** Has a tool that does nothing, and that the person is asked about each time. */
export const kettlePlugin = ServerPlugin.make({
  id: "kettle",
  name: "Kettle",
  description: "",
  layer: Tools.addMade(
    Effect.succeed({
      instructions: "",
      tools: [
        PluginTool.make({
          name: "boil",
          knownAs: "boil",
          description: "Boils water",
          input: Schema.Struct({ for: Schema.String, in: Schema.optionalKey(Schema.String) }),
          category: "dangerous",
          // It was not begun as long as nobody has agreed, so another process may ask again.
          mayRepeat: true,
          run: ({ for: what }) => Effect.succeed(`Water for ${what}`),
        }),
      ],
    }),
  ),
});
/** Has an agent call it, and so wait for as long as nobody answers. */
export const BOIL = call("boil", { for: "Tea" });
