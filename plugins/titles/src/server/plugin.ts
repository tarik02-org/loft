import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { TitleRpcs } from "../TitleRpcs.ts";
import { DESCRIPTION, ID, NAME } from "../Titles.ts";
import { makeTitling } from "./titling.ts";

const handlers = TitleRpcs.toLayer(
  Effect.map(makeTitling(), ({ regenerate, retitle }) =>
    TitleRpcs.of({
      regenerate: ({ threadId }) => regenerate(threadId),
      retitle: ({ threadId, ...title }) => Effect.asVoid(retitle(threadId, title)),
    }),
  ),
);

export const titlesPlugin = ServerPlugin.make({
  id: ID,
  name: NAME,
  description: DESCRIPTION,
  layer: Layer.provide(answers(TitleRpcs), handlers),
});

export default titlesPlugin;
