import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import type { PluginId } from "@loft/domain/Plugin";
import type { ConnectionService } from "@loft/plugin/web/Connections";

/** A service that Loft can be connected with: of a plugin, or of the app itself. */
export interface Service extends Omit<ConnectionService, "id"> {
  /** What links call it. */
  readonly name: SettingsPageId;
  readonly plugin?: PluginId;
}
