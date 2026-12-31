import type { SettingsFound } from "@loft/client/search/settingsSearch";
import type { Icon } from "@loft/plugin/web/Tab";

/** Something in the settings that the search leads to, as it is drawn. */
export interface SettingsEntry extends SettingsFound {
  readonly icon: Icon;
}
