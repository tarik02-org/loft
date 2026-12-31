import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import { PartBoundary } from "@loft/ui/Boundary";
import { Problem } from "@loft/ui/notes";
import { RowsHereContext, ZoneHereContext } from "@loft/plugin/host/zoneHere";
import { useIsUsableHere } from "@loft/plugin/kit/usableHere";
import { OpenConnectionItemContext } from "@loft/plugin/web/Connections";
import type { Connected } from "@loft/plugin/web/Connections";
import { OpenSource } from "@loft/ui/settingsLayout";
import { useContext } from "react";
import type { ComponentType } from "react";

import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { ConnectionChoices } from "#/components/settings/connections/ConnectionChoices.tsx";
import { KnownConnections } from "#/components/settings/connections/KnownConnections.tsx";
import type { Service } from "#/components/settings/connections/service.ts";
import { allServices } from "#/components/settings/connections/services.ts";
import { OnlyEverywhere, usePlaceSettings } from "#/components/settings/place.tsx";
import { useOpenSource } from "#/components/settings/useOpenSource.ts";
import { usePlugins } from "#/plugins/plugins.ts";

/** What the place says that the settings are shown for. */
function ChoicesHere({ service }: { readonly service: Service }) {
  const { settings, inherited, change, problem } = usePlaceSettings();
  const zoneId = useContext(ZoneHereContext);
  return (
    <OpenSource value={useOpenSource()}>
      <Problem error={problem} />
      <ConnectionChoices
        services={[service]}
        own={settings.pluginOptions ?? {}}
        inherited={inherited.pluginOptions}
        zoneId={zoneId}
        onChange={(pluginOptions) => {
          change({ ...settings, pluginOptions });
        }}
      />
    </OpenSource>
  );
}

interface ServicePageProps {
  readonly service: Service;
  readonly connected: ReadonlyArray<Connected>;
}

/** What is connected with a service, of which a zone shows what it can use, and what each place says of it. */
export function ServicePage({ service, connected }: ServicePageProps) {
  const { plugin, title, choices = [], body: Body } = service;
  const isEverywhere = useContext(ZoneHereContext) === undefined;
  const isUsableHere = useIsUsableHere();
  const here = isEverywhere
    ? undefined
    : new Set(connected.filter(({ inZones }) => isUsableHere(inZones)).map(({ key }) => key));
  const open = useContext(OpenConnectionItemContext);
  const openSettings = useOpenSettings();
  const body = (
    <RowsHereContext value={here}>
      <OpenConnectionItemContext
        value={
          open ??
          ((key) => {
            openSettings(service.name, key);
          })
        }
      >
        <Body />
      </OpenConnectionItemContext>
    </RowsHereContext>
  );
  return (
    <PartBoundary
      plugin={plugin}
      says={plugin === undefined ? `Something went wrong in “${title}”` : `The plugin ${plugin} stopped working`}
    >
      {choices.length === 0 ? (
        body
      ) : (
        <>
          <OnlyEverywhere andZones>{body}</OnlyEverywhere>
          <ChoicesHere service={service} />
        </>
      )}
    </PartBoundary>
  );
}

const BODIES = new Map<SettingsPageId, ComponentType>();
/** The same for a page of its own: one for each name, so that it stays as it is while plugins come and go. */
export function bodyOfService(name: SettingsPageId): ComponentType {
  const body =
    BODIES.get(name) ??
    function ServiceBody() {
      const service = allServices(usePlugins().contributed).find((one) => one.name === name);
      return (
        service !== undefined && (
          <KnownConnections services={[service]} isLookedAt={false}>
            {(known) =>
              known.map(({ connected }) => <ServicePage key={name} service={service} connected={connected} />)
            }
          </KnownConnections>
        )
      );
    };
  BODIES.set(name, body);
  return body;
}
