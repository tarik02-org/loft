import { settingsParts } from "@loft/domain/SettingsPart";

export const FRESHNESS = settingsParts({
  modelsDev: {
    title: "models.dev",
    description: "Context windows, prices and reasoning levels of models come from an open database.",
    words: "price cost context window catalog",
  },
  fresh: {
    title: "Keep up to date",
    description: "Loft checks for changes about once a day.",
    words: "models.dev update refresh prices",
  },
});
