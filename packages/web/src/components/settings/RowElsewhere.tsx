import type { SettingsPageId } from "@loft/domain/SettingsPlace";

import { GoOn } from "#/components/settings/GoOn.tsx";
import { pageOfRow } from "#/components/settings/formerRow.ts";
import { SettingsEntries } from "#/components/settings/SettingsEntries.tsx";

interface RowElsewhereProps {
  /** The page that the link has led to. */
  readonly of: SettingsPageId;
  readonly row: string;
}

/** Goes on to the page that has the row of an old link by now, once it is known. */
export const RowElsewhere = ({ of, row }: RowElsewhereProps) => (
  <SettingsEntries>
    {(entries) => {
      const page = pageOfRow(entries, { page: of, row });
      return page === undefined ? null : <GoOn page={page} row={row} />;
    }}
  </SettingsEntries>
);
