import type { ModelTask } from "@loft/domain/ModelTask";
import { settingsParts } from "@loft/domain/SettingsPart";

export const ID = "titles";
export const NAME = "Automatic titles";
export const DESCRIPTION = "Gives each new thread a short title.";

export const TASK: ModelTask = { name: `${ID}/model`, title: NAME };
/** What the person adds to the instructions, in the settings. */
export const TOLD = `${ID}/instructions`;

export const PARTS = settingsParts({
  titles: { title: "How titles are made", words: "name threads rename regenerate" },
  model: { title: "Model", words: "titles name threads" },
  instructions: {
    title: "Instructions",
    description: "Added to what the model is told about titles.",
    words: "titles prompt language",
  },
});
