import type { NotFound } from "@loft/domain/error";
import type { McpProblem, McpServer } from "@loft/domain/McpServer";
import type { McpError, McpSignInNeeded, McpUnreachable } from "@loft/mcp/McpError";
import * as Match from "effect/Match";

import { isOffText } from "@loft/domain/TurnedOff";
import type { McpNeeded } from "./McpRegistry.ts";

type Server = Pick<McpServer, "signIn">;

const CHECK_ADDRESS = "Check its address: most have a path, such as /mcp.";

const DENIED = "It denies access to who is signed in.";

/** What a server says of its credential, as it asks for a sign-in. More rights are no fault of that. */
export const refusalOf = (reason: McpNeeded["reason"]): string | null => {
  switch (reason) {
    case "Unauthorized":
      return "It no longer accepts this sign-in.";
    case "Forbidden":
      return DENIED;
    case "Scope":
      return null;
  }
};

const refusedText = ({ signIn }: Server): string =>
  Match.valueTags(signIn, {
    None: () => "It asks to sign in.",
    Credential: ({ ref }) => `It doesn't accept ${ref}.`,
    OAuth: ({ ref }) => (ref === null ? "You aren't signed in to it yet." : "The sign-in is over."),
  });

export const moreAccess = (scope: string | null): McpProblem => ({
  kind: "Scope",
  text: `It asks for more access${scope === null ? "" : `: ${scope}`}.`,
});

const ofSignIn = (server: Server, { reason, scope }: McpSignInNeeded): McpProblem => {
  switch (reason) {
    case "Unauthorized":
      return { kind: "SignIn", text: refusedText(server) };
    case "Scope":
      return moreAccess(scope);
    case "Forbidden":
      return { kind: "Forbidden", text: DENIED };
  }
};

export const TURNED_OFF: McpProblem = { kind: "Unreachable", text: isOffText("It") };

const ofUnreachable = ({ reason, detail }: McpUnreachable): McpProblem => {
  switch (reason._tag) {
    case "Blocked":
      return {
        kind: "Private",
        text: "Its address is in a private network or doesn't use HTTPS. Allow that for this server first.",
      };
    case "Timeout":
      return { kind: "Unreachable", text: "It didn't respond in time." };
    case "Http":
      return { kind: "Unreachable", text: `It answers with an error (${detail}). ${CHECK_ADDRESS}` };
    case "Off":
      return TURNED_OFF;
    case "Asleep":
      return { kind: "Unreachable", text: `${detail}.` };
    case "Network":
    case "Closed":
    case "Ended":
      return { kind: "Unreachable", text: `It can't be reached: ${detail}.` };
  }
};

/** Its tools would be called as those of a plugin, and rules for the one would count for the other. */
export const nameTaken = (name: string, plugin: string): McpProblem => ({
  kind: "Name",
  text: `The plugin “${plugin}” has tools called ${name} too, so agents get none of this server. Remove it, and add it under another name.`,
});

/** The same for Loft's own. */
export const ownName = (name: string): McpProblem => ({
  kind: "Name",
  text: `Loft calls its own tools ${name}, so agents get none of this server. Remove it, and add it under another name.`,
});

const refusesAll = ({ detail }: { readonly detail: string }): McpProblem => ({
  kind: "Broken",
  text: `It refuses what every MCP server should do: ${detail}.`,
});

/** What goes wrong with a server, in words that say what to do about it. */
export const problemOf = (server: Server, error: McpError | NotFound): McpProblem =>
  Match.valueTags(error, {
    McpSignInNeeded: (needed) => ofSignIn(server, needed),
    McpUnreachable: ofUnreachable,
    McpProtocolBroken: ({ detail }) => ({
      kind: "Broken" as const,
      text: `It doesn't respond like an MCP server: ${detail}. ${CHECK_ADDRESS}`,
    }),
    McpRefused: refusesAll,
    McpUnsupported: refusesAll,
    McpStoreFailed: ({ detail }) => ({
      kind: "SignIn" as const,
      text: `Its sign-in can't be used: ${detail}.`,
    }),
    NotFound: () => ({ kind: "Unreachable" as const, text: "It was removed." }),
  });
