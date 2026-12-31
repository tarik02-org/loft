import { Skills } from "@loft/plugin/server/Skills";
import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { MEMORY } from "../Memory.ts";
import { MemoryRpcs } from "../MemoryRpcs.ts";
import { belongings } from "./belongings.ts";
import { context } from "./context.ts";
import { DREAM } from "./dream.ts";
import { Dreaming } from "./Dreaming.ts";
import { DreamingLive } from "./DreamingLive.ts";
import { DreamStoreLive } from "./DreamStoreLive.ts";
import { handlers } from "./handlers.ts";
import { MemoriesLive } from "./MemoriesLive.ts";
import { MemoryStoreLive } from "./MemoryStoreLive.ts";
import { migrations, topics } from "./migrations.ts";
import { tools } from "./tools.ts";

/** Begins those that are due. */
const dreams = Layer.effectDiscard(Effect.flatMap(Dreaming, ({ work }) => Effect.forkScoped(work)));

/** What agents remember between conversations. */
export const memoryPlugin = ServerPlugin.make({
  id: MEMORY,
  name: "Memory",
  description: "Agents save what they learn, and later agents can use it.",
  tables: { migrations, topics },
  layer: Layer.mergeAll(
    tools,
    context,
    belongings,
    Skills.add(DREAM),
    dreams,
    Layer.provide(answers(MemoryRpcs), handlers),
  ).pipe(
    Layer.provideMerge(Layer.merge(MemoriesLive, DreamingLive)),
    Layer.provide(Layer.merge(MemoryStoreLive, DreamStoreLive)),
  ),
});

export default memoryPlugin;
