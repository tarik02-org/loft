import { KnownConnections } from "#/components/connections/KnownConnections.tsx";
import type { Service } from "#/components/connections/service.ts";
import { PlaceChoices } from "#/components/settings/PlaceChoices.tsx";

interface ConnectionChoicesProps {
  readonly services: ReadonlyArray<Service>;
}

/** What one can choose in a place of the services that something is connected with. */
export const ConnectionChoices = ({ services }: ConnectionChoicesProps) => (
  <KnownConnections services={services.filter(({ choices = [] }) => choices.length > 0)}>
    {(known) =>
      known.map(({ service: { name, choices = [] }, connected }) =>
        connected.length === 0 ? null : <PlaceChoices key={name} options={choices} />,
      )
    }
  </KnownConnections>
);
