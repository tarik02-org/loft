import { settingsParts } from "@loft/domain/SettingsPart";
import type { SettingsThingsProps } from "@loft/plugin/web/SettingsPage";

import { usePortals } from "../client/portals.ts";

export const PARTS = settingsParts({
  address: { title: "Address" },
  domain: { title: "Domain", words: "dns wildcard certificate tls subdomain host" },
  portals: { title: "Open portals", words: "public address share expose tunnel" },
});

/** For the search of the settings. */
export const PortalsFound = ({ children }: SettingsThingsProps) =>
  children(usePortals().map(({ id, name, url }) => ({ key: id, title: name, detail: new URL(url).host })));
