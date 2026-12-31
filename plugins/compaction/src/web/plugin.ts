import { PlaceOptions } from "@loft/plugin/client/PlaceOptions";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import * as Layer from "effect/Layer";

import { DESCRIPTION, FROM, ID, NAME, PARTS, SIZES, TIMES, WHEN } from "../Compaction.ts";

const named = (size: number) => ({ value: size, name: `${size / 1000}K tokens` });
const [usual, ...others] = SIZES;

export const compactionWebPlugin = WebPlugin.make({
  id: ID,
  name: NAME,
  description: DESCRIPTION,
  layer: Layer.mergeAll(
    PlaceOptions.add({ name: WHEN, section: PARTS.compaction, part: PARTS.compactionWhen, choices: TIMES }),
    PlaceOptions.add({
      name: FROM,
      section: PARTS.compaction,
      part: PARTS.compactionFrom,
      choices: [named(usual), ...others.map(named)],
    }),
  ),
});

export default compactionWebPlugin;
