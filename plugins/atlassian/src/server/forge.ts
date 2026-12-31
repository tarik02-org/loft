import { ServiceId } from "@loft/domain/Connection";
import { ForgeKind, PROJECT_KEY } from "@loft/plugin-coding/contract/Forge";
import type { Forge } from "@loft/plugin-coding/contract/Forge";

import { CONFLUENCE_SCOPES } from "./rights.ts";
import { ATTACHMENTS } from "./shownPicture.ts";

/** What an account may open on a site. */
export const JIRA = "Jira";
export const CONFLUENCE = "Confluence";

export const FORGE: Forge = {
  kind: ForgeKind.make("atlassian"),
  name: JIRA,
  accounts: "Atlassian",
  logo: "M11.571 11.513H0a5.218 5.218 0 0 0 5.232 5.215h2.13v2.057A5.215 5.215 0 0 0 12.575 24V12.518a1.005 1.005 0 0 0-1.005-1.005zm5.723-5.756H5.736a5.215 5.215 0 0 0 5.215 5.214h2.129v2.058a5.218 5.218 0 0 0 5.215 5.214V6.758a1.001 1.001 0 0 0-1.001-1.001zM23.013 0H11.455a5.215 5.215 0 0 0 5.215 5.215h2.129v2.057A5.215 5.215 0 0 0 24 12.483V1.005A1.001 1.001 0 0 0 23.013 0Z",
  address: "https://your-team.atlassian.net",
  issuesIn: "project",
  language: "JQL",
  searchedBy: { name: "JQL", example: 'project = ABC AND status = "To do"' },
  pages: [
    {
      kind: "issue",
      path: String.raw`^/(?:browse|(?:.*/)?issues)/(?<repository>${PROJECT_KEY})-(?<number>\d+)(?=/|$)`,
    },
  ],
  pictures: { here: `^/${ATTACHMENTS}$` },
  service: ServiceId.make("atlassian"),
  more: {
    name: CONFLUENCE,
    scopes: CONFLUENCE_SCOPES,
    hint: `Your app needs the Confluence API for it. Add that first, under Permissions at developer.atlassian.com/console/myapps, with ${CONFLUENCE_SCOPES.join(", ")}.`,
  },
};
