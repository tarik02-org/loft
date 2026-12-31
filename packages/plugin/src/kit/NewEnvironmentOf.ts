import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import type { Zones } from "@loft/domain/Zones";

import { fromApp } from "../host/appParts.ts";

export interface NewEnvironmentOfProps {
  /** The row of the plugin's page that it is, as `SshPlaces` of the server's half knows it. */
  readonly row: string;
  readonly page: SettingsPageId;
  /** What the form begins with. */
  readonly name: string;
  readonly host: string;
  readonly zones: Zones;
  readonly onClose: () => void;
}

/** The form of a new environment that is something of the plugin, and follows it: `SshPlaces`. */
export const NewEnvironmentOf = fromApp("NewEnvironmentOf");
