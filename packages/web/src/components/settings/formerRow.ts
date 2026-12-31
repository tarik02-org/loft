import type { SettingsPageId } from "@loft/domain/SettingsPlace";

import type { SettingsEntry } from "#/components/search/settingsEntry.ts";

/** The page that has a row which an old link looks for on another one; nothing if it is there, or nowhere. */
export function pageOfRow(
  entries: ReadonlyArray<SettingsEntry>,
  { page, row }: { readonly page: SettingsPageId; readonly row: string },
): SettingsPageId | undefined {
  const found = entries.filter((entry) => entry.row === row).map((entry) => entry.page);
  return found.includes(page) ? undefined : found[0];
}
