import { ask } from "@loft/database/Store";
import { Items, readAs } from "@loft/plugin/server/Items";
import { ProjectSplits } from "@loft/plugin/server/ProjectSplits";
import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { CraftPages } from "../contract/CraftPages.ts";
import { SHOWN } from "../Craft.ts";
import { CraftRpcs } from "../CraftRpcs.ts";
import { PLUGIN } from "../topics.ts";
import { CraftsLive } from "./Crafts.ts";
import { CraftStore } from "./CraftStore.ts";
import { CraftStoreLive } from "./CraftStoreLive.ts";
import { handlers } from "./handlers.ts";
import { migrations, topics } from "./migrations.ts";
import { CraftPagesLive } from "./pages.ts";
import { tools } from "./tools.ts";

/** Pages of HTML that agents make and show beside the conversation. */
export const craftsPlugin = ServerPlugin.make({
  id: PLUGIN,
  name: "Crafts",
  description: "Agents can make pages, such as a chart or a comparison, and show them beside the thread.",
  tables: { migrations, topics },
  gives: [CraftPages],
  layer: Layer.mergeAll(
    tools,
    // The agent knows it from its own call.
    Items.add(readAs(SHOWN, () => null)),
    Layer.provide(answers(CraftRpcs), handlers),
    CraftPagesLive,
    // The files that they are made of are copied too.
    ProjectSplits.addMade(
      Effect.map(
        CraftStore,
        (store) =>
          ({ from, to }) =>
            ask(store.copyAll(from, to)),
      ),
    ),
  ).pipe(Layer.provide(CraftsLive), Layer.provide(CraftStoreLive)),
});

export default craftsPlugin;
