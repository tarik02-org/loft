/**
 * What Confluence is asked for beside Jira. Atlassian advises its classic scopes, and has only granular ones for pages and
 * comments in version 2 of the API.
 */
export const CONFLUENCE_SCOPES: ReadonlyArray<string> = [
  "search:confluence",
  "read:confluence-user",
  "read:page:confluence",
  "write:page:confluence",
  "read:comment:confluence",
  "write:comment:confluence",
];

/** With which a person signs in to all of a site. */
export const API_TOKEN = "api-token";
