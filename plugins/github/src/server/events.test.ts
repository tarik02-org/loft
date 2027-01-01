import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import { AccountId } from "@loft/plugin-coding/contract/Forge";
import { answering, reply } from "@loft/plugin-coding/testing/answering";
import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as TestClock from "effect/testing/TestClock";

import { makeAdapter } from "./adapter.ts";

const ref = { accountId: AccountId.make("one"), repository: "acme/app", kind: "pull", number: 12 } as const;
const signedIn = Effect.succeed({ address: "https://github.com", token: Redacted.make("key"), username: null });

it.effect("reads at connection, on an event and after a gap, and closes and deletes the subscription on stop", () =>
  Effect.gen(function* () {
    let token = "key";
    const requests: Array<string> = [];
    const resumes: Array<string | undefined> = [];
    const streams: Array<Queue.Queue<string, Cause.Done>> = [];
    const bodies: Array<unknown> = [];
    let closed = 0;

    yield* (yield* HttpServer.HttpServer).serve(
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        requests.push(`${request.method} ${request.url}`);
        if (request.headers["authorization"] !== `Bearer ${token}`) {
          requests.push("expired token");
          return HttpServerResponse.empty({ status: 401 });
        }
        if (request.method === "POST") {
          bodies.push(yield* request.json);
          return HttpServerResponse.jsonUnsafe(
            {
              id: "sub",
              expires_at: "2030-01-01T00:00:00Z",
              events_url: "https://api.github.com/event-subscriptions/sub/events",
            },
            { status: 201 },
          );
        }
        if (request.method === "DELETE") {
          return HttpServerResponse.empty({ status: 204 });
        }
        resumes.push(request.headers["last-event-id"]);
        const stream = yield* Queue.unbounded<string, Cause.Done>();
        streams.push(stream);
        return HttpServerResponse.stream(
          Stream.fromQueue(stream).pipe(
            Stream.prepend([": heartbeat\n\n"]),
            Stream.encodeText,
            Stream.ensuring(
              Effect.sync(() => {
                closed += 1;
              }),
            ),
          ),
          { contentType: "text/event-stream" },
        );
      }),
    );

    const http = HttpClient.mapRequestInput(yield* HttpClient.HttpClient, (request) =>
      HttpClientRequest.setUrl(request, new URL(request.url).pathname),
    );
    const { code } = yield* makeAdapter().pipe(Effect.provideService(HttpClient.HttpClient, http));
    let looks = 0;
    const looked = (count: number) => Effect.sync(() => looks).pipe(waitUntil(`look ${count}`, (n) => n >= count));
    const fiber = yield* code
      .listen(
        ref,
        Effect.map(signedIn, (host) => ({ ...host, token: Redacted.make(token) })),
        Effect.sync(() => {
          looks += 1;
        }),
        Effect.void,
      )
      .pipe(Effect.forkScoped);

    yield* looked(1);
    expect(yield* code.updates(ref.accountId)).toMatchObject({ watching: 1, streams: 1 });
    expect(bodies).toEqual([
      {
        resource_url: "https://github.com/acme/app/pull/12",
        event_types: expect.arrayContaining([
          "com.github.pull_request.state.changed.v1",
          "com.github.pull_request.check_suite.status.changed.v1",
        ]),
      },
    ]);

    const first = streams[0];
    if (first === undefined) {
      return yield* Effect.die("No stream");
    }
    yield* Queue.offer(first, "id: 42\nevent: com.github.pull_request.review.");
    yield* Queue.offer(first, "submitted.v1\ndata: {}\n\n");
    yield* looked(2);
    yield* Queue.offer(first, "id: 43\nevent: com.github.pull_request.check_suite.status.changed.v1\ndata: {}\n\n");
    yield* looked(3);
    yield* TestClock.adjust("10 seconds");
    expect(looks).toBe(4);

    const reconnected = (count: number) =>
      Effect.sync(() => looks).pipe(
        passing("5 seconds"),
        waitUntil("reconnect", (n) => n >= count),
      );
    yield* Queue.end(first);
    yield* reconnected(5);

    // The second connection goes silent, without even a heartbeat.
    yield* TestClock.adjust("45 seconds");
    yield* reconnected(6);
    expect(resumes).toEqual([undefined, "43", "43"]);

    token = "rotated";
    yield* Fiber.interrupt(fiber);
    yield* Effect.sync(() => closed).pipe(waitUntil("all streams closed", (n) => n === 3));
    expect(requests).toEqual([
      "POST /event-subscriptions",
      "GET /event-subscriptions/sub/events",
      "GET /event-subscriptions/sub/events",
      "GET /event-subscriptions/sub/events",
      "DELETE /event-subscriptions/sub",
    ]);
  }).pipe(Effect.scoped, Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("renews a reused subscription before expiry, and replaces one that GitHub ends", () =>
  Effect.gen(function* () {
    const post = "POST api.github.com/event-subscriptions";
    let created = 0;
    const { http, asked } = answering({
      answers: {
        [post]: () => {
          created += 1;
          const id = String(created);
          return {
            id,
            expires_at: id === "1" ? "1970-01-01T00:01:30Z" : "2030-01-01T00:00:00Z",
            events_url: `https://api.github.com/event-subscriptions/${id}/events`,
          };
        },
        "GET api.github.com/event-subscriptions/1/events": ": heartbeat\n\n",
        "GET api.github.com/event-subscriptions/2/events":
          'event: github.stream.end\ndata: {"outcome":"subscription_ended"}\n\n',
        "GET api.github.com/event-subscriptions/3/events": reply(404),
      },
      missing: {},
      textType: "text/event-stream",
    });
    const { code } = yield* makeAdapter().pipe(Effect.provideService(HttpClient.HttpClient, http));

    yield* code.listen(ref, signedIn, Effect.void, Effect.void).pipe(Effect.forkScoped);
    yield* TestClock.adjust("80 seconds");
    expect(asked.filter(({ route }) => route.startsWith("DELETE")).map(({ route }) => route)).toEqual([
      "DELETE api.github.com/event-subscriptions/1",
      "DELETE api.github.com/event-subscriptions/2",
      "DELETE api.github.com/event-subscriptions/3",
    ]);
    expect(asked.filter(({ route }) => route === post)).toHaveLength(3);
  }),
);

it.effect("honors Retry-After and pauses after repeated authentication failures", () =>
  Effect.gen(function* () {
    const after = { "retry-after": "60" };
    const replies = [reply(503, {}, after), reply(429, {}, after), reply(401)];
    const { asked, http } = answering({
      answers: { "POST api.github.com/event-subscriptions": () => replies.shift() ?? reply(401) },
      missing: {},
    });
    const { code } = yield* makeAdapter().pipe(Effect.provideService(HttpClient.HttpClient, http));
    yield* code.listen(ref, signedIn, Effect.void, Effect.void).pipe(Effect.forkScoped);
    yield* TestClock.adjust("55 seconds");
    expect(asked).toHaveLength(1);
    yield* TestClock.adjust("55 seconds");
    expect(asked).toHaveLength(2);
    yield* TestClock.adjust("5 minutes");
    expect(asked).toHaveLength(4);
  }),
);

it.effect("shows polling on the waitlist and lets the account try again without bypassing Retry-After", () =>
  Effect.gen(function* () {
    const refused = reply(403, { message: "Event subscriptions are not enabled for this account" });
    const responses = [refused, reply(429, {}, { "retry-after": "120" }), reply(429, {}, { "retry-after": "30" })];
    const { asked, http } = answering({
      answers: { "POST api.github.com/event-subscriptions": () => responses.shift() ?? refused },
      missing: {},
    });
    const { code } = yield* makeAdapter().pipe(Effect.provideService(HttpClient.HttpClient, http));
    const updates = code.updates(ref.accountId);
    expect(yield* updates).toMatchObject({ watching: 0 });
    const watch = yield* code.listen(ref, signedIn, Effect.void, Effect.void).pipe(Effect.forkScoped);
    yield* TestClock.adjust("1 second");
    expect(yield* updates).toMatchObject({ watching: 1, streams: 0, canRetry: true, retryAt: 3600000 });
    yield* code.retryEvents(ref.accountId);
    yield* TestClock.adjust("1 second");
    expect(yield* updates).toMatchObject({ canRetry: false, retryAt: 121000 });
    yield* code.retryEvents(ref.accountId);
    yield* TestClock.adjust("1 minute");
    expect(asked).toHaveLength(2);

    // The next Retry-After is shorter than the local backoff of 40 seconds.
    yield* TestClock.adjust("1 minute");
    expect(yield* updates).toMatchObject({ canRetry: false, retryAt: 161000 });
    yield* TestClock.adjust("38 seconds");
    expect(asked).toHaveLength(3);
    yield* TestClock.adjust("1 second");
    expect(asked).toHaveLength(4);
    yield* Fiber.interrupt(watch);
    expect(yield* updates).toMatchObject({ watching: 0, canRetry: false });
  }),
);
