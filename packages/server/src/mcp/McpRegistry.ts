import type { NotFound, Rejected } from "@loft/domain/error";
import { McpServer } from "@loft/domain/McpServer";
import type { CreateMcpServer, McpServerName, McpSignIn } from "@loft/domain/McpServer";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { CredentialUser } from "../catalog/CredentialUser.ts";

/** The sign-in a server asked for, as it said it. */
export const McpNeeded = Schema.Struct({
  reason: Schema.Literals(["Unauthorized", "Scope", "Forbidden"]),
  scope: Schema.NullOr(Schema.String),
  resourceMetadataUrl: Schema.NullOr(Schema.String),
});
export type McpNeeded = typeof McpNeeded.Type;

const Json = Schema.Record(Schema.String, Schema.Json);

/** What a server said of itself last. */
export const McpSeen = Schema.Struct({
  title: Schema.String,
  version: Schema.String,
  instructions: Schema.String,
  tools: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      title: Schema.String,
      description: Schema.String,
      inputSchema: Json,
      /** What it promises to answer with besides text. */
      outputSchema: Schema.optionalKey(Json),
      hints: Schema.Struct({
        isReadOnly: Schema.Boolean,
        isDestructive: Schema.NullOr(Schema.Boolean),
        isIdempotent: Schema.Boolean,
      }),
    }),
  ),
  leftOut: Schema.Array(Schema.String),
});
export type McpSeen = typeof McpSeen.Type;

/** All that there is of a server. */
export const KeptMcpServer = Schema.Struct({
  ...McpServer.fields,
  needed: Schema.NullOr(McpNeeded),
  seen: Schema.NullOr(Schema.fromJsonString(McpSeen)),
});
export type KeptMcpServer = typeof KeptMcpServer.Type;

export const McpCredentialUser = Schema.Struct({
  ...CredentialUser.fields,
  title: Schema.String,
  /** Whether the credential is what Loft got by signing in to it, and not one that a person chose. */
  isSignIn: Schema.Boolean,
  /** Why it asks for a sign-in; none for a reason that this version does not know. */
  needed: Schema.NullOr(McpNeeded.fields.reason),
});

/** A server where it is: under its name there may be another one by the time that this one has answered. */
type Placed = Pick<McpServer, "name" | "at">;

/**
 * The servers a person added, with what is remembered of each. It asks none of them. A database that fails is a defect,
 * as for every store here: nobody who asks could do anything about it.
 */
export class McpRegistry extends Context.Service<
  McpRegistry,
  {
    readonly all: Effect.Effect<ReadonlyArray<KeptMcpServer>>;
    /** Without broken ones, as every run of an agent reads it. */
    readonly list: Effect.Effect<ReadonlyArray<McpServer>>;
    /** Those that Loft signs in to with a credential, also broken ones. */
    readonly credentialUsers: Effect.Effect<ReadonlyArray<typeof McpCredentialUser.Type>>;
    readonly get: (name: McpServerName) => Effect.Effect<McpServer, NotFound>;
    readonly create: (
      server: McpServer,
      options: Pick<CreateMcpServer, "level">,
      newId?: string,
    ) => Effect.Effect<McpServer, NotFound | Rejected>;
    /** The one that a request with this ID made. */
    readonly madeAs: (newId: string) => Effect.Effect<McpServer | undefined>;
    /** Forgets what is remembered of it when it is another server from now on. */
    readonly save: (server: McpServer) => Effect.Effect<McpServer, NotFound | Rejected>;
    /** With all that settings and approvals say of it, so that another one of this name starts anew. */
    readonly remove: (name: McpServerName) => Effect.Effect<void>;
    /** Changes that alone, whatever else a person changes meanwhile; false if the server is not there any more, or is another one. */
    readonly setSignIn: (server: Placed, signIn: McpSignIn) => Effect.Effect<boolean>;
    readonly needed: (server: Placed) => Effect.Effect<McpNeeded | null>;
    readonly need: (server: Placed, needed: McpNeeded | null) => Effect.Effect<void>;
    readonly seen: (name: McpServerName) => Effect.Effect<McpSeen | null>;
    readonly see: (server: Placed, seen: McpSeen) => Effect.Effect<void>;
  }
>()("@loft/server/mcp/McpRegistry") {}
