import type { SettingsPageId } from "@loft/domain/SettingsPlace";

import { KnownConnections } from "#/components/settings/connections/KnownConnections.tsx";
import { GoOn } from "#/components/settings/GoOn.tsx";
import type { Page } from "#/components/settings/pages.ts";

interface FirstConnectedProps {
  /** The page that is shown. */
  readonly of: SettingsPageId;
  readonly pages: ReadonlyArray<Page>;
}

/** Goes on to the first page that has something connected, if there is one. */
export const FirstConnected = ({ of, pages }: FirstConnectedProps) => (
  <KnownConnections services={pages.flatMap(({ services = [] }) => services)} isLookedAt={false}>
    {(known) => {
      // Before all that comes first is known, another one may turn out to be the first.
      const first = known.find(({ connected, isKnown }) => connected.length > 0 || !isKnown);
      const page = pages.find(({ services = [] }) => first?.isKnown === true && services.includes(first.service));
      return page === undefined || page.name === of ? null : <GoOn page={page.name} />;
    }}
  </KnownConnections>
);
