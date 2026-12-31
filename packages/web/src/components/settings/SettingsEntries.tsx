import type { PluginInfo } from "@loft/domain/Plugin";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import type { SettingsThing } from "@loft/plugin/web/SettingsPage";
import type { ReactNode } from "react";

import { partKey } from "#/components/frame/page.ts";
import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import type { SettingsEntry } from "#/components/search/settingsEntry.ts";
import { KnownConnections } from "#/components/settings/connections/KnownConnections.tsx";
import type { Service } from "#/components/settings/connections/service.ts";
import { partsOfChoices } from "#/components/settings/PlaceChoices.tsx";
import { elsewhere } from "#/components/settings/elsewhere.ts";
import { allPages, settingsPages } from "#/components/settings/pages.ts";
import type { Page, PagePart } from "#/components/settings/pages.ts";
import type { Contributed } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";

/** The pages of the settings, and those of the app that people look for there. */
export const listedPages = (
  contributed: ReadonlyArray<Contributed>,
  infos: ReadonlyArray<PluginInfo>,
): ReadonlyArray<Page> => [...allPages(settingsPages(contributed, infos)), ...elsewhere(contributed)];

/** Pages, what they are made of, their sections and single settings, by what stands beside each. */
export const partEntries = (pages: ReadonlyArray<Page>): ReadonlyArray<SettingsEntry> =>
  pages.flatMap(({ name, title, icon, parts, under }) => {
    const isWhole = (part: PagePart) => part.name === name;
    const words = parts.filter(isWhole).map(({ page }) => page.words ?? "");
    return [
      {
        id: name,
        kind: "page" as const,
        page: name,
        icon,
        title,
        place: under?.title ?? "Settings",
        words: words.join(" "),
      },
      ...parts.flatMap((part) => [
        ...(isWhole(part) || parts.length === 1
          ? []
          : [
              {
                id: `${name} ${partKey(part.name)}`,
                kind: "part" as const,
                page: name,
                row: partKey(part.name),
                icon: part.page.icon,
                title: part.page.title,
                place: title,
                words: part.page.words ?? "",
              },
            ]),
        ...(part.page.parts ?? []).map((one) => ({
          id: `${name} ${one.id}`,
          kind: "part" as const,
          page: name,
          row: one.id,
          icon,
          title: one.title,
          place: title,
          words: `${one.description ?? ""} ${one.words ?? ""}`,
        })),
      ]),
    ];
  });

interface Source {
  readonly part: PagePart;
  readonly service: Service | undefined;
  readonly toEntry: (thing: SettingsThing) => SettingsEntry;
}

const asThing = ({ id, title, description = "", words = "" }: SettingsPart): SettingsThing => ({
  key: id,
  title,
  words: `${description} ${words}`,
});

/** Asks each page what a person has there, one within the other, as each has a component for it. */
function ThingEntries({
  sources,
  children,
}: {
  readonly sources: ReadonlyArray<Source>;
  readonly children: (entries: ReadonlyArray<SettingsEntry>) => ReactNode;
}): ReactNode {
  const [first, ...rest] = sources;
  if (first === undefined) {
    return children([]);
  }
  const { part, service, toEntry } = first;
  const { plugin } = part;
  const { Things } = part.page;
  const withThings = (things: ReadonlyArray<SettingsThing>) => (
    <ThingEntries sources={rest}>{(others) => children([...things.map(toEntry), ...others])}</ThingEntries>
  );
  if (service !== undefined) {
    return (
      <KnownConnections services={[service]} isLookedAt={false}>
        {(known) =>
          withThings(
            known.flatMap(({ connected, service: { choices = [] } }) =>
              connected.length === 0 ? [] : [...connected, ...partsOfChoices(choices).map(asThing)],
            ),
          )
        }
      </KnownConnections>
    );
  }
  if (Things === undefined) {
    return withThings([]);
  }
  const told = <Things>{withThings}</Things>;
  return plugin === undefined ? (
    told
  ) : (
    <PluginBoundary plugin={plugin} instead={withThings([])}>
      {told}
    </PluginBoundary>
  );
}

/** Draws `children` with all that can be found in the settings: what they have, and what a person has there. */
export function SettingsEntries({
  children,
}: {
  readonly children: (entries: ReadonlyArray<SettingsEntry>) => ReactNode;
}) {
  const { contributed, infos = [] } = usePlugins();
  const pages = listedPages(contributed, infos);
  const sources = pages.flatMap(({ name, title: place, icon, parts, services = [] }) =>
    parts.map((part) => ({
      part,
      // Several have pages of their own.
      service: services.length === 1 ? services[0] : undefined,
      toEntry: ({ key, title, detail, words = "" }: SettingsThing): SettingsEntry => ({
        id: `${name} ${key}`,
        kind: "thing",
        page: name,
        row: key,
        icon,
        title,
        place: detail === undefined ? place : `${place} · ${detail}`,
        words,
      }),
    })),
  );
  return <ThingEntries sources={sources}>{(things) => children([...partEntries(pages), ...things])}</ThingEntries>;
}
