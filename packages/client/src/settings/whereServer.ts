import { environmentOf } from "@loft/domain/McpServer";
import type { McpAt } from "@loft/domain/McpServer";
import type { Environment } from "@loft/domain/Environment";

const nameIn = (environments: ReadonlyArray<Pick<Environment, "id" | "name">>, at: McpAt): string =>
  environments.find(({ id }) => id === environmentOf(at))?.name ?? "an environment that was removed";

/** Where a server is and how it is reached, on one line. */
export const whereServer = (at: McpAt, environments: ReadonlyArray<Pick<Environment, "id" | "name">>): string => {
  switch (at._tag) {
    case "Address":
      return at.url;
    case "AddressThere":
      return `${at.url} in ${nameIn(environments, at)}`;
    case "Command":
      return `${at.command} in ${nameIn(environments, at)}`;
  }
};

/** The same in a word, for a list of many. */
export const placeOfServer = (at: McpAt, environments: ReadonlyArray<Pick<Environment, "id" | "name">>): string =>
  at._tag === "Address" ? new URL(at.url).host : nameIn(environments, at);
