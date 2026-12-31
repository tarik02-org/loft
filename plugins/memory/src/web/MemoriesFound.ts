import type { SettingsThingsProps } from "@loft/plugin/web/SettingsPage";

import { useMemories } from "../client/memory.ts";

/** All of them, for the search of the settings. */
export const MemoriesFound = ({ children }: SettingsThingsProps) =>
  children(
    (useMemories("").data ?? []).map(({ id, name, description }) => ({ key: id, title: name, words: description })),
  );
