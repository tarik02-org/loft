import { signerName } from "@loft/domain/PluginSigner";
import type { PluginAction } from "@loft/domain/Access";
import type { Installed } from "@loft/domain/Request";
import { BACK_PATH, describeSource } from "@loft/domain/Update";

import type { AskOf } from "#/requests/requests.ts";

/** What these say is how a server is reached. */
const SERVER_KINDS: ReadonlySet<string> = new Set(["server.connect", "server.reach", "server.add"]);

/** How the words of an action are written. A diff is as Git writes one. */
export type DetailFormat = "words" | "code" | "diff";

/** What stands over the words of an action, and how these are written. */
export function detailOf(
  { action, key }: Pick<AskOf<"Approval">, "action" | "key">,
  actions: ReadonlyArray<PluginAction> = [],
): { readonly title: string; readonly format: DetailFormat } {
  switch (actions.find(({ kind }) => kind === action.kind)?.detailAs) {
    case "diff":
      return { title: "What changes", format: "diff" };
    case "command":
      return { title: "Command", format: "code" };
    case undefined:
      break;
  }
  const isServer = SERVER_KINDS.has(action.kind);
  // A login is filled in by a tool, which says what for.
  const isCode = (key !== undefined && key.use._tag !== "Filling") || isServer || action.kind === "command.run";
  const title =
    isServer && /^https?:/.test(action.detail)
      ? "Address"
      : isCode
        ? "Command"
        : action.kind === "credential.add"
          ? "What is added"
          : "In the agent's words";
  return { title, format: isCode ? "code" : "words" };
}

type Facts = ReadonlyArray<readonly [name: string, value: string]>;

/** What is known of a build or a plugin beside the agent's words. */
export const factsOf = (of: Installed): Facts =>
  of._tag === "Build"
    ? [
        [of.branch === null ? "Commit" : "Branch", describeSource(of)],
        // Whoever builds without `LOFT_VERSION` says nothing by it.
        ...(of.version === null || of.version === "dev" ? [] : [["Built on", of.version] as const]),
      ]
    : [["Signed by", of.signer === null ? "Nobody" : signerName(of.signer)]];

/** What it can do once it is there. `host` is where Loft is. */
export const reachOf = (of: Installed, host: string): string =>
  of._tag === "Plugin"
    ? "It gets full access to Loft, including your credentials, in every zone."
    : of.isApp
      ? `It can do everything you can do here. If the page stays blank, open ${host}${BACK_PATH} to go back.`
      : "It gets full access to Loft, including your credentials. Agents pause for a moment.";
