import type { NotFound, Rejected } from "@loft/domain/error";
import type { McpClient, McpClientNeeded, McpServerName, McpSignInEnd } from "@loft/domain/McpServer";
import { CALLBACKS } from "@loft/domain/wayBack";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** Signing in to MCP servers on their pages, with OAuth. */
export class McpSignIns extends Context.Service<
  McpSignIns,
  {
    /** Where servers find out who we are; none if they cannot reach us. */
    readonly documentUrl: Effect.Effect<string | null>;
    /** Answers with the page to open. Only the browser it is for can finish it, once and within an hour. */
    readonly start: (
      name: McpServerName,
      options: {
        /** Under which address the browser has Loft open. */
        readonly origin: string;
        /** The secret the browser has from another sign-in; without it, it gets one. */
        readonly browser: string | undefined;
        readonly client: McpClient | null;
        readonly isFromShell: boolean;
      },
    ) => Effect.Effect<{ readonly page: string; readonly browser: string }, NotFound | Rejected | McpClientNeeded>;
    /** Takes what the browser brings back. Agents that waited for the sign-in go on. */
    readonly finish: (
      callback: URLSearchParams,
      browser: string | undefined,
    ) => Effect.Effect<
      | { readonly end: "unknown"; readonly name?: undefined }
      | { readonly end: Exclude<McpSignInEnd, "unknown">; readonly name: McpServerName }
    >;
    /** Agents that waited for somebody to sign in to it go on. */
    readonly goOn: (name: McpServerName) => Effect.Effect<void>;
  }
>()("@loft/server/mcp/McpSignIns") {}

export const CALLBACK = CALLBACKS.mcp;
export const DOCUMENT = "/api/mcp/client";
export const CLIENT_NAME = "Loft";

/** The settings of a server in the app, where a person signs in. */
export const settingsUrl = (home: string, name: McpServerName | undefined, end?: McpSignInEnd): string =>
  `${home}/connections?${new URLSearchParams({ section: "mcp", ...(name === undefined ? {} : { row: name }), ...(end === undefined ? {} : { signIn: end }) }).toString()}`;
