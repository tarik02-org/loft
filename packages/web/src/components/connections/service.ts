import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import type { PluginId } from "@loft/domain/Plugin";
import { addedTo } from "@loft/plugin/host/contributed";
import type { Contributed } from "@loft/plugin/host/contributed";
import { Connections } from "@loft/plugin/web/Connections";
import type { ConnectionService } from "@loft/plugin/web/Connections";

/** A service that Loft can be connected with: of a plugin, or of the app itself. */
export interface Service extends Omit<ConnectionService, "id"> {
  /** What links call it. */
  readonly name: SettingsPageId;
  readonly plugin?: PluginId;
}

export const pluginServices = (contributed: ReadonlyArray<Contributed>): ReadonlyArray<Service> =>
  addedTo(contributed, Connections).map(({ plugin, thing }) =>
    Object.assign({}, thing, { name: thing.id ?? plugin, plugin }),
  );
