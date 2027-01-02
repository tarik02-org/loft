import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { CredentialRef } from "@loft/domain/Credential";
import { Keychain } from "@loft/plugin/server/Keychain";
import type { ToNotify } from "@loft/plugin/server/NotificationChannels";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import type { Topic } from "../Topic.ts";
import { makeChannel } from "./channel.ts";
import { TopicStore } from "./TopicStore.ts";

const TOKEN = CredentialRef.make("loft/ntfy");
const ONE: ToNotify = {
  threadId: undefined,
  kind: undefined,
  title: "Tides at the pier",
  body: "Is done",
  url: "https://loft.example/threads/1",
  isQuiet: false,
  before: undefined,
};

/** A server of ntfy that answers with these, one after another, and then takes everything. */
const ntfy = Effect.fnUntraced(function* (topic: Topic | undefined, ...answers: ReadonlyArray<number>) {
  const left = [...answers];
  const asked: Array<{ readonly what: string; readonly token: string | undefined; readonly body: unknown }> = [];
  const around = Layer.mergeAll(
    NodeCrypto.layer,
    Layer.mock(TopicStore, { get: Effect.succeed(topic) }),
    Layer.mock(Keychain, {
      read: () => Effect.succeed({ token: Redacted.make("tk_tide"), username: null, connection: null }),
    }),
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request, url) =>
        Effect.sync(() => {
          const { body } = request;
          asked.push({
            what: `${request.method} ${url.href}`,
            token: request.headers["authorization"],
            body: body._tag === "Uint8Array" ? JSON.parse(new TextDecoder().decode(body.body)) : undefined,
          });
          return HttpClientResponse.fromWeb(request, new Response("{}", { status: left.shift() ?? 200 }));
        }),
      ),
    ),
  );
  const channel = yield* Effect.provide(makeChannel(), around);
  return { asked, channel };
});

const OPEN: Topic = { address: "https://ntfy.sh/my-loft", credential: null };

it.effect("sends a message to the topic, changes the same one later, and deletes it", () =>
  Effect.gen(function* () {
    const { asked, channel } = yield* ntfy(OPEN);
    const id = yield* channel.tell(ONE);
    expect(asked).toEqual([
      {
        what: "POST https://ntfy.sh/",
        token: undefined,
        body: {
          topic: "my-loft",
          title: "Tides at the pier",
          message: "Is done",
          click: "https://loft.example/threads/1",
          priority: 3,
          sequence_id: id,
        },
      },
    ]);
    expect(yield* channel.tell({ ...ONE, isQuiet: true, before: id })).toBe(id);
    expect(asked[1]?.body).toMatchObject({ priority: 2, sequence_id: id });
    yield* channel.takeBack(id);
    expect(asked[2]?.what).toBe(`DELETE https://ntfy.sh/my-loft/${id}`);
  }),
);

it.effect("says who it is where the topic has a token", () =>
  Effect.gen(function* () {
    const { asked, channel } = yield* ntfy({ ...OPEN, credential: TOKEN });
    yield* channel.takeBack(yield* channel.tell(ONE));
    expect(asked.map(({ token }) => token)).toEqual(["Bearer tk_tide", "Bearer tk_tide"]);
  }),
);

it.effect("is tried again where the server is busy or broken, and not where it will never take it", () =>
  Effect.gen(function* () {
    const { channel } = yield* ntfy(OPEN, 429, 503, 403, 400, 401);
    const failures = yield* Effect.forEach([1, 2, 3, 4, 5], () => Effect.flip(channel.tell(ONE)));
    expect(failures.map(({ isFinal }) => isFinal)).toEqual([false, false, true, true, true]);
    for (const one of [failures[2], failures[4]]) {
      expect(one?.detail).toBe("ntfy didn't accept the token, or the topic needs one");
    }
  }),
);

it.effect("leaves a message where it is that a server cannot delete, and is not ready without a topic", () =>
  Effect.gen(function* () {
    const { channel } = yield* ntfy(OPEN, 405, 500, 429);
    yield* channel.takeBack("one");
    expect(yield* Effect.flip(channel.takeBack("one"))).toMatchObject({ isFinal: false });
    expect(yield* Effect.flip(channel.takeBack("one"))).toMatchObject({ isFinal: false });
    expect(yield* channel.isReady).toBe(true);
    const { asked, channel: none } = yield* ntfy(undefined);
    expect(yield* none.isReady).toBe(false);
    expect(yield* Effect.flip(none.tell(ONE))).toMatchObject({ isFinal: true });
    expect(asked).toEqual([]);
  }),
);
