import { ModelTasks } from "@loft/plugin/client/ModelTasks";
import { Commands } from "@loft/plugin/web/Commands";
import { Entries } from "@loft/plugin/web/Entries";
import { Pages } from "@loft/plugin/web/Pages";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import * as Layer from "effect/Layer";
import { TypeIcon } from "lucide-react";

import { DESCRIPTION, ID, NAME, PARTS, TASK } from "../Titles.ts";
import { REGENERATE, regenerate } from "./regenerate.ts";
import { TitleSettings } from "./TitleSettings.tsx";

export const titlesWebPlugin = WebPlugin.make({
  id: ID,
  name: NAME,
  description: DESCRIPTION,
  layer: Layer.mergeAll(
    ModelTasks.add(TASK),
    Commands.add({ command: REGENERATE }),
    Entries.addMade(regenerate),
    Pages.add({
      at: "settings",
      about: "plugin",
      title: NAME,
      icon: TypeIcon,
      parts: Object.values(PARTS),
      body: TitleSettings,
    }),
  ),
});

export default titlesWebPlugin;
