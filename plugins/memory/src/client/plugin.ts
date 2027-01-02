import { Calls } from "@loft/plugin/client/Calls";
import * as ClientPlugin from "@loft/plugin/client/ClientPlugin";
import { ModelTasks } from "@loft/plugin/client/ModelTasks";
import * as Layer from "effect/Layer";

import { DREAM, MEMORY } from "../Memory.ts";
import { CALLS } from "./calls.ts";
import { Client, makeMemory } from "./memory.ts";

/** What the app knows of the plugin, however it is drawn. */
export const memoryClient = ClientPlugin.make({
  id: MEMORY,
  name: "Memory",
  description: "What agents remember between threads.",
  layer: Layer.mergeAll(Layer.effect(Client, makeMemory()), Calls.add(CALLS), ModelTasks.add(DREAM)),
});
