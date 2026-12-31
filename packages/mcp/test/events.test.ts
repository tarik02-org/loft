import { stays, waitFor, waitUntil } from "@loft/domain/testing/waiting";
import { McpServer } from "@modelcontextprotocol/server";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Latch from "effect/Latch";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { describe, expect, it } from "@effect/vitest";

import { McpStoreFailed } from "../src/McpError.ts";
import type { McpEventItem } from "../src/McpEvents.ts";
import { McpWebhook, makeWebhooks } from "../src/McpWebhooks.ts";
import type { McpWebhookDelivery, McpWebhookStore, McpWebhooks } from "../src/McpWebhooks.ts";
import { connect, makeTracker } from "../src/testing/harness.ts";
import { makeIssueEvents } from "../src/testing/issueEvents.ts";
import { legacy, modern, serve } from "../src/testing/servers.ts";

/** The server refuses requests that do not repeat this argument in a header. */
const project = { type: "string" as const, "x-mcp-header": "Project" };

/** A tracker whose issues are events. */
const makeIssues = (receiver?: string) => {
  const { extension, issues, forget } = makeIssueEvents({ receiver, project });
  return {
    open: (...titles: ReadonlyArray<string>) => {
      for (const title of titles) {
        issues.push({ eventId: `e${issues.length}`, data: { title } });
      }
    },
    forget,
    makeServer: () => new McpServer({ name: "issues", version: "1" }, { extensions: [extension] }),
  };
};

const titles = (items: ReadonlyArray<McpEventItem>) =>
  items.flatMap((item) => (item._tag === "Event" ? [item.event.data["title"]] : []));

const start = { name: "issue.opened", arguments: { project: "Їжак" } };

it.live("lists what events there are, and says when there are none", () =>
  Effect.gen(function* () {
    const connection = yield* connect(yield* serve(() => modern(makeIssues().makeServer).serve));
    expect(yield* connection.events.types).toMatchObject([
      {
        name: "issue.opened",
        description: "An issue was opened.",
        deliveries: expect.arrayContaining(["Poll", "Push"]),
      },
    ]);
    const without = yield* connect(yield* serve(() => legacy(() => makeTracker()).serve));
    expect(without.events.isSupported).toBe(false);
    expect(yield* Effect.flip(without.events.types)).toMatchObject({ _tag: "McpUnsupported" });
    expect(yield* Effect.flip(Stream.runDrain(without.events.subscribe({ name: "issue.opened" })))).toMatchObject({
      _tag: "McpUnsupported",
    });
  }),
);

describe.each(["Poll", "Push"] as const)("by %s", (delivery) => {
  it.live("goes on from a stored position on another connection", () =>
    Effect.gen(function* () {
      const tracker = makeIssues();
      const url = yield* serve(() => modern(tracker.makeServer).serve);
      const items = yield* Effect.scoped(
        Effect.gen(function* () {
          const { events } = yield* connect(url);
          const isStarted = yield* Latch.make();
          const reading = yield* Effect.forkChild(
            events.subscribe({ ...start, delivery }).pipe(
              Stream.tap(({ _tag }) => (_tag === "Started" ? isStarted.open : Effect.void)),
              Stream.takeUntil((item) => item._tag === "Position" && item.cursor === "2"),
              Stream.runCollect,
            ),
          );
          yield* isStarted.await;
          tracker.open("one", "two");
          return yield* Fiber.join(reading).pipe(waitFor("both issues and the position after them"));
        }),
      );
      expect(items[0]).toEqual({ _tag: "Started" });
      expect(titles(items)).toEqual(["one", "two"]);
      expect(items.at(-1)).toEqual({ _tag: "Position", cursor: "2" });

      tracker.open("three");
      const { events } = yield* connect(url);
      const next = yield* events.subscribe({ ...start, delivery, cursor: "2" }).pipe(
        Stream.takeUntil(({ _tag }) => _tag === "Event"),
        Stream.runCollect,
        waitFor("the third issue"),
      );
      expect(titles(next)).toEqual(["three"]);
      expect(next).not.toContainEqual({ _tag: "Gap" });
    }),
  );

  it.live("tells that events were missed", () =>
    Effect.gen(function* () {
      const tracker = makeIssues();
      const url = yield* serve(() => modern(tracker.makeServer).serve);
      tracker.open("one", "two", "three");
      tracker.forget();
      tracker.open("four");
      const { events } = yield* connect(url);
      const items = yield* events.subscribe({ ...start, delivery, cursor: "1" }).pipe(
        Stream.takeUntil(({ _tag }) => _tag === "Event"),
        Stream.runCollect,
        waitFor("the fourth issue"),
      );
      const told = items.filter(({ _tag }) => _tag !== "Started");
      expect(told).toEqual([{ _tag: "Gap" }, expect.objectContaining({ _tag: "Event" })]);
      expect(titles(items)).toEqual(["four"]);
    }),
  );
});

const encodeWebhook = Schema.encodeSync(Schema.fromJsonString(McpWebhook));
const decodeWebhook = Schema.decodeSync(Schema.fromJsonString(McpWebhook));

/** Keeps subscriptions as JSON, as a database would. */
const memoryStore = () => {
  const rows = new Map<string, string>();
  const get = (key: string) => {
    const row = rows.get(key);
    return row === undefined ? null : decodeWebhook(row);
  };
  const store: McpWebhookStore = {
    get: (key) => Effect.sync(() => get(key)),
    put: (webhook) => Effect.sync(() => void rows.set(webhook.key, encodeWebhook(webhook))),
    update: (key, change) =>
      Effect.sync(() => {
        const before = get(key);
        if (before !== null) {
          rows.set(key, encodeWebhook({ ...before, ...change }));
        }
      }),
  };
  return { store, get };
};

/** Our server with the handler at `/hooks/<key>`. */
const receive = (webhooks: McpWebhooks, port = 0) =>
  serve(
    () => (request) =>
      Effect.gen(function* () {
        return HttpServerResponse.toWeb(
          yield* webhooks
            .handle(new URL(request.url).pathname.replace("/hooks/", ""))
            .pipe(Effect.provideService(HttpServerRequest.HttpServerRequest, HttpServerRequest.fromWeb(request))),
        );
      }),
    port,
  );

const collect = Effect.gen(function* () {
  const queue = yield* Queue.unbounded<McpWebhookDelivery>();
  return {
    queue,
    deliver: (_: McpWebhook, delivery: McpWebhookDelivery) => Effect.asVoid(Queue.offer(queue, delivery)),
    next: Queue.take(queue).pipe(waitFor("something at the webhook")),
  };
});

const until = (what: string, isSo: () => boolean) => Effect.sync(isSo).pipe(waitUntil(what, (so) => so));

const event = (title: string) => ({ _tag: "Event", event: { name: "issue.opened", data: { title } } });

it.live("receives by webhook, also what happens while we restart", () =>
  Effect.gen(function* () {
    const { store, get } = memoryStore();
    const inbox = yield* collect;
    // The receiver's port has to be known to the tracker, and stay the same.
    const receiver = yield* Effect.scoped(serve(() => () => Effect.succeed(new Response())));
    const port = Number(new URL(receiver).port);
    const tracker = makeIssues(receiver);
    const url = yield* serve(() => modern(tracker.makeServer).serve);

    yield* Effect.scoped(
      Effect.gen(function* () {
        const webhooks = makeWebhooks({ store, deliver: inbox.deliver });
        yield* receive(webhooks, port);
        const { events } = yield* connect(url);
        yield* webhooks.add({
          key: "k1",
          url: `${receiver}/hooks/k1`,
          event: start.name,
          arguments: start.arguments,
        });
        yield* Effect.forkScoped(webhooks.keep(events, "k1"));
        yield* until("the webhook to be taken", () => typeof get("k1")?.id === "string");
        tracker.open("one");
        expect(yield* inbox.next).toMatchObject(event("one"));
        // The position is kept once it is delivered.
        yield* until("the place it has come to", () => get("k1")?.cursor === "1");
      }),
    );
    const before = get("k1");
    expect(before).toMatchObject({ cursor: "1", id: expect.any(String) });
    expect(before?.refreshBefore).toBeGreaterThan(Date.now());

    // Nobody listens now.
    tracker.open("two");
    // oxlint-disable-next-line loft/tests-wait -- it is sent once in vain by then, which nobody hears
    yield* Effect.sleep("300 millis");

    const webhooks = makeWebhooks({ store, deliver: inbox.deliver });
    yield* receive(webhooks, port);
    // No connection is open yet: what is stored is enough to take it.
    expect(yield* inbox.next).toMatchObject(event("two"));

    const { events } = yield* connect(url);
    yield* Effect.forkScoped(webhooks.keep(events, "k1"));
    expect(yield* Effect.sync(() => get("k1")?.id).pipe(stays((id) => id === before?.id))).toBe(before?.id);
    tracker.open("three");
    expect(yield* inbox.next).toMatchObject(event("three"));
  }),
);

it.live("says that an event is taken only once it is", () =>
  Effect.gen(function* () {
    const { store, get } = memoryStore();
    const inbox = yield* collect;
    const ids: Array<string> = [];
    const webhooks = makeWebhooks({
      store,
      deliver: Effect.fnUntraced(function* (webhook, delivery) {
        ids.push(delivery._tag === "Event" ? delivery.deliveryId : delivery._tag);
        if (ids.length === 1) {
          return yield* new McpStoreFailed({ detail: "the disk is full" });
        }
        yield* inbox.deliver(webhook, delivery);
      }),
    });
    const receiver = yield* receive(webhooks);
    const tracker = makeIssues(receiver);
    const { events } = yield* connect(yield* serve(() => modern(tracker.makeServer).serve));
    yield* webhooks.add({ key: "k1", url: `${receiver}/hooks/k1`, event: start.name, arguments: start.arguments });
    yield* Effect.forkScoped(webhooks.keep(events, "k1"));
    yield* until("the webhook to be taken", () => typeof get("k1")?.id === "string");
    tracker.open("one");
    expect(yield* inbox.next).toMatchObject(event("one"));
    expect(ids.length).toBe(2);
    expect(ids[0]).toBe(ids[1]);
    yield* until("the place it has come to", () => get("k1")?.cursor === "1");
  }),
);

it.live("takes nothing that the server did not sign, or that is of no subscription", () =>
  Effect.gen(function* () {
    const { store } = memoryStore();
    const inbox = yield* collect;
    const webhooks = makeWebhooks({ store, deliver: inbox.deliver });
    const receiver = yield* receive(webhooks);
    yield* webhooks.add({ key: "k1", url: `${receiver}/hooks/k1`, event: start.name, arguments: {} });
    yield* store.update("k1", { id: "s1" });
    const post = (key: string, id: string) =>
      Effect.gen(function* () {
        const response = yield* Effect.promise(() =>
          fetch(`${receiver}/hooks/${key}`, {
            method: "POST",
            headers: {
              "webhook-id": "w1",
              "webhook-timestamp": String(Math.floor(Date.now() / 1000)),
              "webhook-signature": `v1,${btoa("x".repeat(32))}`,
              "x-mcp-subscription-id": id,
            },
            body: JSON.stringify({ eventId: "e", name: "issue.opened", timestamp: "2026-01-01T00:00:00Z", data: {} }),
          }),
        );
        return response.status;
      });
    expect(yield* post("k1", "s1")).toBe(401);
    expect(yield* post("k1", "s2")).toBe(503);
    expect(yield* post("k2", "s1")).toBe(410);
    expect(yield* Queue.size(inbox.queue)).toBe(0);
  }),
);

it.live("fails when the server refuses the subscription", () =>
  Effect.gen(function* () {
    const { store } = memoryStore();
    const webhooks = makeWebhooks({ store, deliver: () => Effect.void });
    const receiver = yield* receive(webhooks);
    const { events } = yield* connect(yield* serve(() => modern(makeIssues(receiver).makeServer).serve));
    yield* webhooks.add({ key: "k1", url: `${receiver}/hooks/k1`, event: "issue.unknown", arguments: {} });
    expect(yield* Effect.flip(webhooks.keep(events, "k1"))).toMatchObject({ _tag: "McpRefused" });
    expect(
      yield* Effect.flip(Stream.runDrain(events.subscribe({ name: "issue.unknown", delivery: "Poll" }))),
    ).toMatchObject({ _tag: "McpRefused" });
  }),
);
