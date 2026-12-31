import { makeIssueEvents } from "@loft/mcp/testing/issueEvents";
import { serve } from "@loft/mcp/testing/servers";
import { createMcpHandler, fromJsonSchema, McpServer } from "@modelcontextprotocol/server";
import type { WebhookSender } from "@modelcontextprotocol/server/ext/events";
import { nodeWebhookSender } from "@modelcontextprotocol/server/ext/events/node";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";

import { freePort } from "../localServer.ts";

export interface Post {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/**
 * An MCP server that tells of issues, on a port it keeps while it is down. `issue.opened` can be heard from where one
 * was, and takes a project to hear only of its issues; `ping` tells only who listens.
 */
export const makeEventTracker = Effect.fnUntraced(function* (options: { readonly receiver?: string } = {}) {
  const all = yield* Effect.scope;
  let isOffered = true;
  let isUnreachable = false;
  let watcher: ((post: Post) => void) | undefined;
  const send = nodeWebhookSender();
  const webhookSender: WebhookSender = (request) => {
    watcher?.(request);
    return isUnreachable ? Promise.resolve({ status: 500, body: "" }) : send(request);
  };
  const { extension, issues, forget } = makeIssueEvents({
    receiver: options.receiver,
    webhookSender,
    isHeard: (data, project) => project === undefined || data["project"] === project,
  });
  const ping = extension.registerEvent("ping", {
    description: "Somebody rang.",
    emitOnly: true,
    replay: false,
    payloadSchema: fromJsonSchema<Record<string, unknown>>({ type: "object" }),
  });
  const handler = createMcpHandler(
    () => new McpServer({ name: "tracker", version: "1" }, { extensions: isOffered ? [extension] : [] }),
    {
      legacy: "reject",
      logger: {},
    },
  );

  const port = yield* freePort;
  let running: Scope.Closeable | undefined;
  let ended = 0;
  const answer = Effect.fnUntraced(function* (request: Request) {
    const asked = request.method === "POST" ? yield* Effect.promise(() => request.clone().text()) : "";
    const response = yield* Effect.promise(() => handler.fetch(request));
    if (response.ok && asked.includes('"events/unsubscribe"')) {
      ended += 1;
    }
    return response;
  });
  const start = Effect.gen(function* () {
    running = yield* Scope.fork(all);
    yield* Scope.provide(
      serve(() => answer, port),
      running,
    );
  });
  const stop = Effect.suspend(() => {
    const open = running;
    running = undefined;
    return open === undefined ? Effect.void : Scope.close(open, Exit.void);
  });
  yield* start;
  let opened = 0;
  return {
    url: `http://127.0.0.1:${port}`,
    start,
    stop,
    /** Opens an issue. The same `id` is the same event. */
    open: (
      title: string,
      more: Record<string, unknown> = {},
      { id, at }: { readonly id?: string; readonly at?: string } = {},
    ) => {
      opened += 1;
      issues.push({
        eventId: id ?? `issue-${opened}`,
        data: { title, ...more },
        ...(at === undefined ? {} : { timestamp: at }),
      });
    },
    ping: (data: Record<string, unknown>) => Effect.promise(() => ping.emit({ data })),
    /** Forgets what happened so far. */
    forget,
    /** Shows what is posted to webhooks from now on. */
    watchPosts: (watch: ((post: Post) => void) | undefined) => {
      watcher = watch;
    },
    /** How many webhooks it was told to post to no more. */
    ended: () => ended,
    /** Whether it fails to reach any webhook. */
    setUnreachable: (is: boolean) => {
      isUnreachable = is;
    },
    /** Has no events any more. */
    withdraw: () => {
      isOffered = false;
    },
  };
});
export type Tracker = Effect.Success<ReturnType<typeof makeEventTracker>>;
