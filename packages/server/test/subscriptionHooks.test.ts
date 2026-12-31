import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { serveHere } from "@loft/utils/testing/serveHere";
import { passing, stays, waitUntil } from "@loft/domain/testing/waiting";
import type { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Mac from "effect/crypto/Mac";
import * as Schema from "effect/Schema";

import type { Subscriptions } from "../src/events/Subscriptions.ts";
import { HOOKS_PATH } from "../src/events/webhookDelivery.ts";
import type { Post } from "./support/fakes/mcpTracker.ts";
import { makeEventsHere, titles } from "./support/kits/eventsHere.ts";

// Events that an MCP server sends to an address of Loft, without a server of Loft but for that address.

const bytesOf = (text: string) => new TextEncoder().encode(text);
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));
const NOBODY = "00000000-0000-4000-8000-000000000000";

const desk = Effect.gen(function* () {
  let receiver: Pick<Subscriptions["Service"], "receive"> | undefined;
  let isReached = true;
  const home: string = yield* serveHere(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const { pathname } = new URL(request.url, "http://loft.test");
      const answer = receiver?.receive(pathname.slice(HOOKS_PATH.length + 1));
      return yield* answer ?? Effect.succeed(HttpServerResponse.empty({ status: 502 }));
    }),
  );
  const here = yield* makeEventsHere({ home, isReached: () => isReached });
  const begin = Effect.gen(function* () {
    const server = yield* here.start;
    receiver = server;
    const stop = Effect.andThen(
      Effect.sync(() => {
        receiver = undefined;
      }),
      server.stop,
    );
    return { ...server, stop };
  });
  const server = yield* begin;
  const hookOf = (id: ThreadId) =>
    Effect.map(here.store.kept({}), (all) => {
      const one = all.find(({ threadId }) => threadId === id);
      return { key: one?.hookKey ?? "", id: one?.hookId ?? null };
    });
  const post = (key: string, headers: Readonly<Record<string, string>>, body: string) =>
    Effect.map(
      Effect.promise(() => fetch(`${home}${HOOKS_PATH}/${key}`, { method: "POST", headers, body })),
      ({ status }) => status,
    );
  return {
    ...here,
    server,
    begin,
    hookOf,
    post,
    reach: (is: boolean) => Effect.sync(() => void (isReached = is)),
    /** One that listens, with its subscription. */
    listener: Effect.gen(function* () {
      const thread = yield* here.thread();
      return { ...thread, made: yield* server.subscribe(thread.id, here.wanted()) };
    }),
  };
});

/** Posts an event signed with a secret that is not the subscription's. */
const forge = Effect.fnUntraced(function* (
  { post }: Pick<Effect.Success<typeof desk>, "post">,
  key: string,
  id: string,
) {
  const at = String(Math.floor((yield* Clock.currentTimeMillis) / 1000));
  const body = encodeJson({
    eventId: "forged",
    name: "issue.opened",
    timestamp: "2026-01-01T00:00:00Z",
    data: { title: "forged" },
  });
  const signature = yield* Effect.gen(function* () {
    const mac = yield* Mac.Mac;
    return yield* mac.sign(yield* mac.generateKey(Mac.hmacSha256), bytesOf(`w1.${at}.${body}`));
  }).pipe(Effect.provide(NodeCrypto.layer));
  const headers = {
    "content-type": "application/json",
    "webhook-id": "w1",
    "webhook-timestamp": at,
    "webhook-signature": `v1,${Base64.encode(signature)}`,
    "x-mcp-subscription-id": id,
  };
  return yield* post(key, headers, body);
});

it.effect("hears by webhook, also what was sent while it was away, and goes on with the same one", () =>
  Effect.gen(function* () {
    const { tracker, listener, heard, hookOf, server, begin, store } = yield* desk;
    const thread = yield* listener;
    const hook = yield* hookOf(thread.id);
    const secret = (yield* store.hook(hook.key))?.sealed;
    tracker.open("one");
    yield* heard(thread, 1);
    yield* server.stop;
    tracker.open("two");
    yield* begin;
    const all = yield* heard(thread, 2);
    expect(hook.id).not.toBeNull();
    expect(titles(all)).toEqual(["one", "two"]);
    expect(yield* hookOf(thread.id)).toEqual(hook);
    // Or what is on its way by then would be refused.
    expect((yield* store.hook(hook.key))?.sealed).toEqual(secret);
  }),
);

it.effect("takes nothing with a wrong signature or for an unknown key", () =>
  Effect.gen(function* () {
    const here = yield* desk;
    const { tracker, listener, heard, hookOf } = here;
    const thread = yield* listener;
    const { key, id } = yield* hookOf(thread.id);
    const statuses = yield* Effect.forEach([key, NOBODY, "no key"], (one) => forge(here, one, id ?? ""));
    tracker.open("real");
    expect(statuses).toEqual([401, 410, 410]);
    expect(titles(yield* heard(thread, 1))).toEqual(["real"]);
  }),
);

it.effect("takes an event that is sent again for the one it was, and counts it once", () =>
  Effect.gen(function* () {
    const { tracker, listener, heard, hookOf, post, server } = yield* desk;
    const thread = yield* listener;
    const { key } = yield* hookOf(thread.id);
    const sent: Array<Post> = [];
    tracker.watchPosts((one) => sent.push(one));
    tracker.open("once");
    yield* heard(thread, 1);
    tracker.watchPosts(undefined);
    const again = sent.find(({ body }) => body.includes("once"));
    const status = yield* post(key, again?.headers ?? {}, again?.body ?? "");
    tracker.open("after");
    expect(titles(yield* heard(thread, 2))).toEqual(["once", "after"]);
    expect(status).toBe(204);
    expect(yield* server.list).toMatchObject([{ events: 2 }]);
  }),
);

it.effect("listens itself where the server does not reach the webhook, or its address leads to a private network", () =>
  Effect.gen(function* () {
    const { tracker, listener, heard, hookOf, reach } = yield* desk;
    tracker.setUnreachable(true);
    const one = yield* listener;
    tracker.setUnreachable(false);
    yield* reach(false);
    const other = yield* listener;
    tracker.open("listened to");
    expect([(yield* hookOf(one.id)).id, (yield* hookOf(other.id)).id]).toEqual([null, null]);
    expect(titles([...(yield* heard(one, 1)), ...(yield* heard(other, 1))])).toEqual(["listened to", "listened to"]);
  }),
);

it.effect("tells the server to stop once it is over, and keeps no secret of it", () =>
  Effect.gen(function* () {
    const { tracker, listener, hookOf, server, store, untold } = yield* desk;
    const thread = yield* listener;
    const { key } = yield* hookOf(thread.id);
    const before = yield* store.hook(key);
    const posts: Array<Post> = [];
    tracker.watchPosts((one) => posts.push(one));
    const ended = tracker.ended();
    yield* server.end(thread.made.id, "person");
    yield* Effect.sync(tracker.ended).pipe(
      passing("100 millis"),
      waitUntil("the tracker to be told to stop", (count) => count > ended),
    );
    tracker.open("late");
    expect(before?.sealed.length).toBeGreaterThan(0);
    expect(yield* store.hook(key)).toBeUndefined();
    expect(yield* Effect.succeed(posts).pipe(stays(({ length }) => length === 0))).toEqual([]);
    expect(yield* untold(thread.id)).toEqual([]);
  }),
);

it.effect("has the server send nothing while its thread is put away, and hears then what it has kept", () =>
  Effect.gen(function* () {
    const { tracker, listener, hookOf, store, untold, settle, heard } = yield* desk;
    const thread = yield* listener;
    const { key } = yield* hookOf(thread.id);
    const posts: Array<Post> = [];
    tracker.watchPosts((one) => posts.push(one));
    const ended = tracker.ended();
    yield* settle(thread);
    yield* Effect.sync(tracker.ended).pipe(
      passing("100 millis"),
      waitUntil("the tracker to be told to stop", (count) => count > ended),
    );
    yield* store.hook(key).pipe(waitUntil("no hook to be left", (hook) => hook === undefined));
    tracker.open("one");
    tracker.open("two");
    expect(yield* Effect.succeed(posts).pipe(stays(({ length }) => length === 0))).toEqual([]);
    expect(yield* untold(thread.id)).toEqual([]);

    yield* settle(thread, false);
    yield* hookOf(thread.id).pipe(
      passing("100 millis"),
      waitUntil("a hook again", ({ id }) => id !== null),
    );
    tracker.open("three");
    expect(new Set(titles(yield* heard(thread, 3)))).toEqual(new Set(["one", "two", "three"]));
  }),
);
