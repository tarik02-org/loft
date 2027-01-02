import { Generators } from "@loft/plugin/server/Generators";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";

import { makeAsking } from "./asking.ts";

export const openaiImagesPlugin = ServerPlugin.make({
  id: "openai-images",
  name: "OpenAI images",
  description: "Has models of your providers make images, where these are asked for as at OpenAI.",
  layer: Generators.addMade(
    Effect.map(makeAsking(), (make) => ({ makes: "image" as const, protocols: ["openai-images" as const], make })),
  ),
});

export default openaiImagesPlugin;
