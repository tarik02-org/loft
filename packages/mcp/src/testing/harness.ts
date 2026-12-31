import { McpServer, fromJsonSchema, inputRequired, inputResponse } from "@modelcontextprotocol/server";
import * as JsonText from "@loft/utils/JsonText";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

import { connectHttp } from "../connect.ts";
import type { McpHttpOptions } from "../connect.ts";
import type { McpOutcome } from "../McpConnection.ts";

/** Connects to a server of a test, which is on this machine. */
export const connect = (url: string, options: Partial<McpHttpOptions> = {}) =>
  connectHttp({ name: "tracker", url, privateHosts: ["127.0.0.1"], ...options });

export const done = <A>(outcome: McpOutcome<A>): A => {
  if (outcome._tag !== "Done") {
    throw new Error("the server asks for something");
  }
  return outcome.value;
};

export const PIXEL = Uint8Array.of(137, 80, 78, 71);
const base64 = Buffer.from(PIXEL).toString("base64");

const untilAborted = (signal: AbortSignal) =>
  Effect.callback<void>((resume) => {
    signal.addEventListener("abort", () => resume(Effect.void));
  });

const object = (properties: Record<string, object> = {}) =>
  fromJsonSchema<Record<string, unknown>>({ type: "object", properties });

/** What a test watches of the server's side. */
export const makeProbe = () => ({
  isCancelled: Deferred.makeUnsafe<void>(),
  isStarted: Deferred.makeUnsafe<void>(),
  listings: 0,
});

export const makeTracker = (probe = makeProbe(), options: { readonly ttlMs?: number } = {}): McpServer => {
  const server = new McpServer(
    { name: "tracker", title: "Issue Tracker", version: "1.2.3" },
    {
      instructions: "Look before you write.",
      capabilities: { tools: { listChanged: true }, prompts: {}, resources: {} },
      cacheHints: { "tools/list": { ttlMs: options.ttlMs ?? 0, cacheScope: "private" } },
    },
  );
  server.server.use("tools/list", (request, context, next) => {
    probe.listings += 1;
    return next(request, context);
  });
  server.registerTool(
    "add",
    {
      title: "Add numbers",
      description: "Adds two numbers.",
      inputSchema: object({ a: { type: "number" }, b: { type: "number" } }),
      outputSchema: object({ sum: { type: "number" } }),
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    ({ a, b }) => ({
      content: [{ type: "text", text: `${Number(a) + Number(b)}` }],
      structuredContent: { sum: Number(a) + Number(b) },
    }),
  );
  server.registerTool("draw", {}, () => ({
    content: [
      { type: "image", data: base64, mimeType: "image/png" },
      { type: "resource", resource: { uri: "file:///a.bin", mimeType: "application/zip", blob: base64 } },
      { type: "resource", resource: { uri: "file:///a.txt", text: "hello" } },
      { type: "resource_link", uri: "note://1", name: "note" },
    ],
  }));
  server.registerTool("fail", {}, () => ({ content: [{ type: "text", text: "no such issue" }], isError: true }));
  server.registerTool("count", {}, ({ mcpReq: { _meta: meta, notify } }) =>
    Effect.forEach([1, 2, 3], (progress) =>
      Effect.promise(() =>
        notify({
          method: "notifications/progress",
          params: { progressToken: meta?.progressToken ?? 0, progress, total: 3, message: "counting" },
        }),
      ),
    ).pipe(Effect.as({ content: [{ type: "text" as const, text: "counted" }] }), Effect.runPromise),
  );
  server.registerTool("hang", {}, (context) =>
    Deferred.succeed(probe.isStarted, undefined).pipe(
      Effect.andThen(untilAborted(context.mcpReq.signal)),
      Effect.andThen(Deferred.succeed(probe.isCancelled, undefined)),
      Effect.as({ content: [] }),
      Effect.runPromise,
    ),
  );
  server.registerTool("book", { inputSchema: object({ city: { type: "string" } }) }, ({ city }, context) => {
    const response = inputResponse(context.mcpReq.inputResponses, "details");
    if (response.kind === "missing") {
      return inputRequired({
        requestState: `state of ${String(city)}`,
        inputRequests: {
          details: inputRequired.elicit({
            message: "Who travels?",
            requestedSchema: {
              type: "object",
              properties: {
                email: { type: "string", format: "email", title: "E-mail", maxLength: 40 },
                nights: { type: "integer", minimum: 1, maximum: 30, default: 2 },
                room: {
                  type: "string",
                  oneOf: [
                    { const: "s", title: "Single" },
                    { const: "d", title: "Double" },
                  ],
                },
                extras: { type: "array", items: { type: "string", enum: ["breakfast", "parking"] } },
                isMember: { type: "boolean" },
              },
              required: ["email"],
            },
          }),
        },
      });
    }
    const said = response.kind === "elicit" ? { action: response.action, content: response.content ?? null } : null;
    return {
      content: [{ type: "text", text: JsonText.of({ city, said, state: context.mcpReq.requestState() ?? null }) }],
    };
  });
  server.registerResource("note", "note://1", { mimeType: "text/plain" }, () => ({
    contents: [{ uri: "note://1", mimeType: "text/plain", text: "remember" }],
  }));
  return server;
};
