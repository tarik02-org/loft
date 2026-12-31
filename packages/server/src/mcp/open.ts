import type { McpServer } from "@loft/domain/McpServer";
import type { ThreadId } from "@loft/domain/Thread";
import * as Connect from "@loft/mcp/connect";
import type { McpAuthorization } from "@loft/mcp/McpAuthorization";
import type { McpConnection, McpOnAsk } from "@loft/mcp/McpConnection";
import { McpStoreFailed } from "@loft/mcp/McpError";
import type { McpError } from "@loft/mcp/McpError";
import * as McpOAuth from "@loft/mcp/McpOAuth";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";

import { Credentials } from "../credentials/Credentials.ts";
import { CredentialUses } from "../credentials/CredentialUses.ts";
import { headersOf } from "../credentials/headers.ts";
import { keychainGrant } from "./grants.ts";
import { McpInside } from "./McpInside.ts";
import type { ForThread } from "./McpInside.ts";
import { McpRegistry } from "./McpRegistry.ts";

export const privateHostsOf = ({ at }: Pick<McpServer, "at">) =>
  at._tag === "Address" && at.isPrivate ? ("all" as const) : [];

/** Tells of each failure on a connection, whoever makes use of it. */
const observed = (connection: McpConnection, tell: (error: McpError) => Effect.Effect<void>): McpConnection => {
  const all = <A>(effect: Effect.Effect<A, McpError>) => Effect.tapError(effect, tell);
  return {
    server: connection.server,
    tools: all(connection.tools),
    callTool: (name, input, options) => all(connection.callTool(name, input, options)),
    changes: Stream.tapError(connection.changes, tell),
    skills: {
      list: all(connection.skills.list),
      read: (skill, file) =>
        Effect.tapError(connection.skills.read(skill, file), (error) =>
          error._tag === "McpSkillRejected" ? Effect.void : tell(error),
        ),
    },
    events: {
      isSupported: connection.events.isSupported,
      types: all(connection.events.types),
      subscribe: (options) => Stream.tapError(connection.events.subscribe(options), tell),
      subscribeWebhook: (target, options) => all(connection.events.subscribeWebhook(target, options)),
      unsubscribeWebhook: (target) => all(connection.events.unsubscribeWebhook(target)),
    },
  };
};

/** What requests to a server are signed with. That it was used is written down. */
export const authorizationOf = Effect.fnUntraced(function* (
  server: McpServer,
  threadId: ThreadId | undefined,
): Effect.fn.Return<McpAuthorization | undefined, never, Credentials | CredentialUses> {
  const { signIn } = server;
  if (signIn._tag === "None" || signIn.ref === null) {
    return undefined;
  }
  const { ref } = signIn;
  const credentials = yield* Credentials;
  yield* (yield* CredentialUses).record(ref, { by: "mcpServer", at: server.name, threadId });
  return signIn._tag === "OAuth"
    ? McpOAuth.authorizeWith({ store: yield* keychainGrant(ref), privateHosts: privateHostsOf(server) })
    : {
        // Read for each request, so a value that a person replaced counts at once.
        headers: credentials.current(ref).pipe(
          Effect.flatMap((value) => headersOf(ref, value)),
          Effect.map(Record.map(Redacted.value)),
          Effect.catchTag(["NoHeaders", "NotFound", "NoToken", "StoreUnavailable"], ({ message }) =>
            Effect.fail(new McpStoreFailed({ detail: message })),
          ),
        ),
      };
});

interface DialOptions extends ForThread {
  /** Answers what servers of 2025 ask in the middle of a call. */
  readonly onAsk?: McpOnAsk;
}

/** Connects to a server, signed in as it is said, wherever it is. */
export const dialMcp = Effect.fn("dialMcp")(function* (server: McpServer, { onAsk, ...forThread }: DialOptions = {}) {
  const { name, at } = server;
  const asked = { name, ...(onAsk === undefined ? {} : { onAsk }) };
  if (at._tag === "Command") {
    const inside = yield* McpInside;
    return yield* Connect.connectProgram({ ...asked, start: inside.program(name, at, forThread) });
  }
  const ask = at._tag === "Address" ? undefined : yield* (yield* McpInside).asking(at);
  const authorization = yield* authorizationOf(server, forThread.threadId);
  return yield* Connect.connectHttp({
    ...asked,
    url: at.url,
    privateHosts: privateHostsOf(server),
    ...(ask === undefined ? {} : { ask }),
    ...(authorization === undefined ? {} : { authorization }),
  });
});

interface OpenOptions extends DialOptions {
  /** Told once the connection is of no use any more. */
  readonly onBroken: Effect.Effect<void>;
  /** Set for one that an agent has connected for its thread, of which the settings know nothing. */
  readonly isOfThread?: boolean;
}

/** Connects to a server a person added, signed in as they said, and remembers when it asks for another sign-in. */
export const openMcp = Effect.fn("openMcp")(function* (
  server: McpServer,
  { onBroken, isOfThread = false, ...options }: OpenOptions,
) {
  const registry = yield* McpRegistry;
  const tell = (error: McpError): Effect.Effect<void> => {
    if (error._tag === "McpSignInNeeded" && !isOfThread) {
      const { reason, scope, resourceMetadataUrl } = error;
      return registry.need(server, { reason, scope, resourceMetadataUrl });
    }
    return error._tag === "McpUnreachable" ? onBroken : Effect.void;
  };
  const connection = yield* dialMcp(server, options).pipe(
    // Whatever was wrong may be right the next time, such as after a sign-in.
    Effect.tapError((error) => (error._tag === "McpUnreachable" ? Effect.void : onBroken)),
    Effect.tapError(tell),
  );
  return observed(connection, tell);
});
