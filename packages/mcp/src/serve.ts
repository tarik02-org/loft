import { McpServer, createMcpHandler, fromJsonSchema } from "@modelcontextprotocol/server";
import { EventsError, EventsExtension } from "@modelcontextprotocol/server/ext/events";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import type { McpServed, McpServing } from "./McpServing.ts";
import { asJsonObject, toSdk } from "./sdk.ts";
import { sent } from "./sent.ts";

/** Between two looks for who listens, each of which waits until there is something. */
const PAUSE_MS = 200;
/** After so long without a word it is looked all the same, as a word may be lost. */
const SILENCE = Duration.minutes(1);
const POLL_MS = 5000;

const BROKEN = "Something went wrong in the server. Its log says what.";

const schemaOf = (schema: object) => fromJsonSchema<Record<string, unknown>>({ type: "object", ...schema });

/**
 * Serves tools and events over HTTP, by the official SDK: Effect's own server knows no events. Clients of the protocol
 * of 2026 get all of it. Older ones get the tools, each request by itself, as there are no sessions.
 */
export const makeServing = Effect.fn("makeServing")(function* <Who>(served: McpServed<Who>) {
  const run = toSdk(yield* Effect.context());
  /** By the ID: the extension knows no more of who listens. */
  const known = new Map<string, Who>();
  /** What the extension is to say of a subscription goes through it as a defect: it knows only its own errors. */
  const whoIs = (principal: string | null) =>
    Effect.suspend(() => {
      const who = principal === null ? undefined : known.get(principal);
      return who === undefined
        ? Effect.die(new EventsError("forbidden", "Nobody knows who asks"))
        : Effect.succeed(who);
    });

  /** Those that are open, by what ends them. The answer that opens one waits for its first look. */
  const open = new WeakSet<AbortSignal>();

  const extension = new EventsExtension({
    checkIntervalMs: PAUSE_MS,
    defaultNextPollMs: POLL_MS,
    getPrincipal: (context) => context.http?.authInfo?.clientId ?? null,
    onerror: (error) => void run(Effect.logWarning("Events were not told to an MCP client", { error })),
  });
  for (const { name, description, inputSchema, refusal, stirs, since } of served.events) {
    extension.registerEvent(name, {
      description,
      inputSchema: schemaOf(inputSchema),
      payloadSchema: schemaOf({}),
      // Only while the client is there: to call elsewhere, the server would have to trust the address.
      delivery: { webhook: false },
      onSubscribe: ({ principal }, input) =>
        run(
          Effect.gen(function* () {
            const reason = yield* refusal(yield* whoIs(principal), asJsonObject(input));
            if (reason !== undefined) {
              return yield* Effect.die(new EventsError("notFound", reason));
            }
          }),
        ),
      check: ({ principal, mode, maxEvents = 100, signal }, input, cursor) =>
        run(
          Effect.gen(function* () {
            const [who, given] = [yield* whoIs(principal), asJsonObject(input)];
            const look = since(who, given, cursor, maxEvents);
            const isWaiting = mode === "push" && open.has(signal);
            open.add(signal);
            const happened = yield* isWaiting
              ? stirs(who, given).pipe(
                  Stream.mapEffect(() => look),
                  Stream.filter((found) => found.cursor !== cursor),
                  Stream.runHead,
                  Effect.timeoutOption(SILENCE),
                  Effect.flatMap((found) =>
                    Option.match(Option.flatten(found), { onNone: () => look, onSome: Effect.succeed }),
                  ),
                )
              : look;
            return {
              events: happened.events.map(({ id, at, data }) => ({ eventId: id, timestamp: at, data })),
              cursor: happened.cursor,
              hasMore: happened.hasMore,
            };
          }),
          signal,
        ),
    });
  }

  const serverFor = Effect.fnUntraced(function* (principal: string | null) {
    const { instructions, tools, hasEvents } = yield* served.offer(yield* whoIs(principal));
    const server = new McpServer(
      { name: served.name, version: served.version },
      { instructions, ...(hasEvents ? { extensions: [extension] } : {}) },
    );
    for (const tool of tools) {
      server.registerTool(
        tool.name,
        {
          description: tool.description,
          inputSchema: schemaOf(tool.inputSchema),
          annotations: { readOnlyHint: tool.isReadOnly },
        },
        (input, context) =>
          run(
            tool.run(asJsonObject(input)).pipe(
              Effect.catchDefect((defect) =>
                Effect.as(
                  Effect.logError("A tool broke that an MCP client called", { tool: tool.name, error: defect }),
                  { text: BROKEN, isError: true },
                ),
              ),
              Effect.map(({ text, isError }) => ({ content: [{ type: "text" as const, text }], isError })),
            ),
            context.mcpReq.signal,
          ),
      );
    }
    return server;
  });

  const handler = yield* Effect.acquireRelease(
    Effect.sync(() =>
      createMcpHandler(({ authInfo }) => run(serverFor(authInfo?.clientId ?? null)), {
        logger: {},
        onerror: (error) => void run(Effect.logDebug("A request of an MCP client was not answered right", { error })),
      }),
    ),
    ({ close }) => Effect.promise(() => close().catch(() => {})),
  );

  const answer: McpServing<Who> = Effect.fnUntraced(
    function* (who) {
      const asked = yield* HttpServerRequest.HttpServerRequest;
      const clientId = served.idOf(who);
      known.set(clientId, who);
      // The scope is that of the request, and ends too when the client is gone.
      const request = yield* HttpServerRequest.toWeb(asked, { signal: yield* Effect.abortSignal });
      // The secret is of no use there.
      const authInfo = { token: "", clientId, scopes: [] };
      return sent(yield* Effect.interruptible(Effect.tryPromise(() => handler.fetch(request, { authInfo }))));
    },
    Effect.catchTag(["RequestParseError", "RouteNotFound", "InternalError", "UnknownError"], (error) =>
      Effect.as(
        Effect.logWarning("A request of an MCP client could not be answered", { error }),
        HttpServerResponse.empty({ status: 400 }),
      ),
    ),
  );
  return answer;
});
