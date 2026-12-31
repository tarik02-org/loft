import { settingsParts } from "@loft/domain/SettingsPart";

export const PARTS = settingsParts({
  tidying: { title: "Tidying" },
  dream: {
    title: "Dream",
    description: "Agents merge and correct changed memories, and ask before deleting any.",
    words: "clean up merge schedule consolidate night",
  },
  model: { title: "Dream model", words: "default model memory dream" },
  history: {
    title: "History",
    description: "Changes made together are undone together, for up to 90 days.",
    words: "undo restore changes deleted",
  },
});
