import { Models } from "@loft/plugin/server/Models";
import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ModelsDevRpcs } from "../ModelsDevRpcs.ts";
import { handlers } from "./handlers.ts";
import { PLUGIN } from "../topics.ts";
import { migrations, topics } from "./migrations.ts";
import { ModelsDev } from "./ModelsDev.ts";
import { ModelsDevLive } from "./ModelsDevLive.ts";

/** What is known of models, by the open database of https://models.dev. */
export const modelsDevPlugin = ServerPlugin.make({
  id: PLUGIN,
  name: "models.dev",
  description:
    "Context windows, prices and other facts about models, from an open database. It comes with Loft and stays up to date.",
  tables: { migrations, topics },
  layer: Layer.merge(
    Models.addMade(Effect.map(ModelsDev, ({ catalog }) => catalog)),
    Layer.provide(answers(ModelsDevRpcs), handlers),
  ).pipe(Layer.provide(ModelsDevLive)),
});

export default modelsDevPlugin;
