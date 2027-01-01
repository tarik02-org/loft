import { PartBoundary } from "@loft/ui/Boundary";
import { Problem } from "@loft/ui/notes";
import { RowsHereContext, ZoneHereContext } from "@loft/plugin/host/zoneHere";
import { useIsUsableHere } from "@loft/plugin/kit/usableHere";
import { OpenConnectionItemContext } from "@loft/plugin/web/Connections";
import type { Connected } from "@loft/plugin/web/Connections";
import { OpenSource } from "@loft/ui/settingsLayout";
import { useContext } from "react";

import type { PlaceChoicesProps } from "#/components/settings/PlaceChoices.tsx";
import { PlaceChoices } from "#/components/settings/PlaceChoices.tsx";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import type { Service } from "#/components/connections/service.ts";
import { OnlyEverywhere, usePlaceSettings } from "#/components/settings/place.tsx";
import { useOpenSource } from "#/components/settings/useOpenSource.ts";

/** What the place says that the settings are shown for. */
function ChoicesHere({ options }: PlaceChoicesProps) {
  const { problem } = usePlaceSettings();
  return (
    <OpenSource value={useOpenSource()}>
      <Problem error={problem} />
      <PlaceChoices options={options} />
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
          {connected.length > 0 && <ChoicesHere options={choices} />}
        </>
      )}
    </PartBoundary>
  );
}
