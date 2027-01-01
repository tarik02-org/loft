import type { PluginId } from "@loft/domain/Plugin";
import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import { partId, settingsParts } from "@loft/domain/SettingsPart";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { Addresses } from "@loft/plugin/client/Addresses";
import type { AddressOption } from "@loft/plugin/client/Addresses";
import { EnvironmentServers } from "@loft/plugin/web/EnvironmentServers";
import { Pages } from "@loft/plugin/web/Pages";
import { StorageKinds } from "@loft/plugin/web/StorageKinds";
import type { Icon } from "@loft/plugin/web/Tab";
import { BotIcon, FilesIcon, PuzzleIcon, ServerIcon } from "lucide-react";

import { partKey } from "#/components/frame/page.ts";
import { KINDS } from "#/components/connections/kinds.ts";
import { allServices } from "#/components/connections/services.ts";
import { addedAt, addedTo, lookedOf } from "@loft/plugin/host/contributed";
import type { Contributed } from "@loft/plugin/host/contributed";

type All = ReadonlyArray<Contributed>;

export const { addresses: ADDRESSES } = settingsParts({ addresses: { title: "Addresses", words: "download mirror" } });
export const addressPart = ({ name, title, hint }: AddressOption): SettingsPart => ({
  id: partId(name),
  title,
  ...(hint === undefined ? {} : { description: hint }),
});
export const addressesOf = (id: PluginId, contributed: All): ReadonlyArray<AddressOption> =>
  addedTo(contributed, Addresses).flatMap(({ plugin, thing }) => (plugin === id ? [thing] : []));

/** What people know a plugin by elsewhere. */
export const iconOf = (id: PluginId, contributed: All): Icon =>
  [
    ...addedTo(contributed, Pages),
    ...addedTo(contributed, EnvironmentServers),
    ...addedTo(contributed, StorageKinds),
    // That of a chat is added by the plugin that has all of them, and goes by the name of its own.
    ...allServices(contributed).flatMap((thing) => [
      { plugin: thing.name, thing },
      { plugin: thing.plugin, thing },
    ]),
    ...lookedOf(contributed, "engine"),
  ].find(({ plugin }) => plugin === id)?.thing.icon ?? PuzzleIcon;

interface PlaceOfPlugin {
  readonly section: SettingsPageId;
  readonly row?: string;
  readonly title: string;
  readonly icon: Icon;
  /** What it is one of, where its name does not say what it is for. */
  readonly of?: string;
}

/** Where people look for what the plugin has by what it is for. */
export const placesOf = (id: PluginId, contributed: All): ReadonlyArray<PlaceOfPlugin> => [
  ...addedAt(contributed, Pages, "settings").flatMap(({ plugin, thing: { about, title, icon } }) =>
    plugin !== id || about === "plugin"
      ? []
      : [about === "models" ? { section: id, title: "Models", icon: BotIcon } : { section: id, title, icon }],
  ),
  ...allServices(contributed).flatMap((service, _, services) => {
    const kind = KINDS.find((one) => one.for === service.for);
    // That of a chat is added by the plugin that has all of them, and goes by the name of its own.
    const isOfIt = service.plugin === id || service.name === id;
    return !isOfIt || kind === undefined
      ? []
      : [
          // One that is alone there has no page beside that of what it is for.
          services.some((other) => other !== service && other.for === service.for)
            ? { section: service.name, title: service.title, icon: service.icon, of: kind.title }
            : { section: kind.name, title: kind.title, icon: kind.icon },
        ];
  }),
  ...(addedTo(contributed, EnvironmentServers).some(({ plugin }) => plugin === id)
    ? [
        {
          section: "environments" as const,
          row: partKey("environment-providers"),
          title: "Environments",
          icon: ServerIcon,
        },
      ]
    : []),
  ...(addedTo(contributed, StorageKinds).some(({ plugin }) => plugin === id)
    ? [{ section: "files" as const, title: "Storage", icon: FilesIcon }]
    : []),
];
