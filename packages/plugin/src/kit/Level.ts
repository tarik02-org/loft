import type { SettingsPageId } from "@loft/domain/SettingsPlace";

import { fromApp } from "../host/appParts.ts";

/** A row of the plugin's page that is one of its `Equipment`, or a group of these by its key: `groupNamed`. */
export type LevelProps = { readonly page: SettingsPageId; readonly row: string } | { readonly group: string };

/**
 * How usual the one of a row is, such as "On demand", for the `state` of the row. It leads to where that is said. One in
 * a group shows it only where it is another one than that of the group.
 */
export const Level = fromApp("Level");
