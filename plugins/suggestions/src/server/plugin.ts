import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Layer from "effect/Layer";

import { DESCRIPTION, ID, NAME } from "../Suggestion.ts";
import { SuggestionRpcs } from "../SuggestionRpcs.ts";
import { handlers } from "./handlers.ts";

export const suggestionsPlugin = ServerPlugin.make({
  id: ID,
  name: NAME,
  description: DESCRIPTION,
  layer: Layer.provide(answers(SuggestionRpcs), handlers),
});

export default suggestionsPlugin;
