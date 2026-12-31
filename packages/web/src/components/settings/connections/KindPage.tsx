import { WELL } from "@loft/domain/ConnectionStatus";
import { useIsUsableHere } from "@loft/plugin/kit/usableHere";
import { OpenConnectionItemContext } from "@loft/plugin/web/Connections";
import type { Connected, ConnectedFor } from "@loft/plugin/web/Connections";
import { Button } from "@loft/ui/button";
import { ConnectionMark } from "@loft/ui/ConnectionStatus";
import { Empty } from "@loft/ui/notes";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { SettingsOutline } from "@loft/ui/SettingsOutline";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { useContext, useState } from "react";

import { PlaceContext } from "#/components/settings/place.tsx";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { Adding, offersOf } from "#/components/settings/connections/AddTo.tsx";
import type { Chosen } from "#/components/settings/connections/AddTo.tsx";
import { KnownConnections } from "#/components/settings/connections/KnownConnections.tsx";
import type { KnownService } from "#/components/settings/connections/KnownConnections.tsx";
import { ServicePage } from "#/components/settings/connections/ServicePage.tsx";
import type { Service } from "#/components/settings/connections/service.ts";
import { useServicesFor } from "#/components/settings/connections/services.ts";
import { useIsBack, wayOf } from "#/components/settings/connections/wayOf.ts";

interface KindProps {
  readonly of: ConnectedFor;
  readonly title: string;
}

interface RowProps {
  readonly service: Service;
  readonly one: Connected;
}

function Row({ service, one: { key, title, name, detail, state = WELL, icon } }: RowProps) {
  const openSettings = useOpenSettings();
  const openItem = useContext(OpenConnectionItemContext);
  const place = useContext(PlaceContext);
  return (
    <SettingsRow
      id={null}
      title={name ?? title}
      icon={icon ?? service.icon}
      description={detail}
      state={<ConnectionMark state={state} />}
      onOpen={() => {
        if (service.Item !== undefined && openItem !== undefined) {
          openItem(key);
        } else {
          openSettings(service.name, key, place);
        }
      }}
    />
  );
}

/** All that is connected for something, or what of it can be used in the zone that the page is shown for. */
function Rows({ title, known }: Pick<ChoicesProps, "known" | "title">) {
  const isUsableHere = useIsUsableHere();
  const rows = known.flatMap(({ service, connected }) =>
    connected
      .filter(({ inZones }) => isUsableHere(inZones))
      .map((one) => <Row key={`${service.name} ${one.key}`} service={service} one={one} />),
  );
  return (
    <SettingsSection id={null} title={title}>
      {rows.length === 0 ? <Empty>None in this zone.</Empty> : rows}
    </SettingsSection>
  );
}

interface ChoicesProps {
  readonly title: string;
  readonly known: ReadonlyArray<KnownService>;
  readonly onChoose: (chosen: Chosen) => void;
}

/** All that can be connected for something. */
export const Choices = ({ title, known, onChoose }: ChoicesProps) => (
  <SettingsSection id={null} title={title}>
    {offersOf(known).map(({ service, key, title: name, icon }) => (
      <SettingsRow
        key={`${service.name} ${key}`}
        id={null}
        title={name}
        icon={icon}
        control={
          <Button
            size="xs"
            variant="outline"
            aria-label={`Connect ${name}`}
            onClick={() => {
              onChoose({ service, which: key });
            }}
          >
            Connect
          </Button>
        }
      />
    ))}
  </SettingsSection>
);

/** What is connected for something, or can be. */
export function KindPage({ of, title }: KindProps) {
  const services = useServicesFor(of);
  const isSearched = useIsSearched();
  const isBack = useIsBack();
  // Its form may go on after the first thing is connected, when the page has no choices any more.
  const [chosen, setChosen] = useState<Chosen>();
  return (
    <>
      <KnownConnections isLookedAt services={services}>
        {(known) => {
          // Services that have pages of their own are found there, and what can be connected is found by its name.
          if (isSearched && (services.length > 1 || known.every(({ connected }) => connected.length === 0))) {
            return null;
          }
          const way = wayOf(known, isBack);
          switch (way._tag) {
            case "Waiting":
              return isSearched ? null : <SettingsOutline />;
            case "Choices":
              return <Choices title={title} known={known} onChoose={setChosen} />;
            case "Service":
              return <ServicePage key={way.known.service.name} {...way.known} />;
            case "Rows":
              return <Rows title={title} known={known} />;
          }
        }}
      </KnownConnections>
      <Adding
        chosen={chosen}
        onClose={() => {
          setChosen(undefined);
        }}
      />
    </>
  );
}
