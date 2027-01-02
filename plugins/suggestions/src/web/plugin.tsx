import { ModelTasks } from "@loft/plugin/client/ModelTasks";
import { PlaceOptions } from "@loft/plugin/client/PlaceOptions";
import { Hints } from "@loft/plugin/web/Hints";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { CHOICES, DESCRIPTION, ID, NAME, NEXT, PARTS, TASK } from "../Suggestion.ts";
import { makeShared, Next, within } from "./Next.tsx";

export const suggestionsWebPlugin = WebPlugin.make({
  id: ID,
  name: NAME,
  description: DESCRIPTION,
  layer: Layer.mergeAll(
    ModelTasks.add(TASK),
    PlaceOptions.add({ name: NEXT, section: PARTS.suggestions, part: PARTS.suggestionsNext, choices: CHOICES }),
    Hints.addMade(
      Effect.map(makeShared(), (shared) => {
        const inSuggestions = within(shared);
        return [(props) => inSuggestions(<Next {...props} />)];
      }),
    ),
  ),
});

export default suggestionsWebPlugin;
