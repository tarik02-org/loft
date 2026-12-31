import { KnownConnections } from "#/components/settings/connections/KnownConnections.tsx";
import type { Service } from "#/components/settings/connections/service.ts";
import { PlaceChoices } from "#/components/settings/PlaceChoices.tsx";
import type { PlaceChoicesProps } from "#/components/settings/PlaceChoices.tsx";

interface ConnectionChoicesProps extends Omit<PlaceChoicesProps, "options"> {
  readonly services: ReadonlyArray<Service>;
}

/** What one can choose in a place of the services that something is connected with. */
export const ConnectionChoices = ({ services, ...place }: ConnectionChoicesProps) => (
  <KnownConnections isLookedAt={false} services={services.filter(({ choices = [] }) => choices.length > 0)}>
    {(known) =>
      known.map(({ service: { name, choices = [] }, connected }) =>
        connected.length === 0 ? null : <PlaceChoices key={name} options={choices} {...place} />,
      )
    }
  </KnownConnections>
);
