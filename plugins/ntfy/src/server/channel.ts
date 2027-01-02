import { Keychain } from "@loft/plugin/server/Keychain";
import { NotTold } from "@loft/plugin/server/NotificationChannels";
import type { NotificationChannel } from "@loft/plugin/server/NotificationChannels";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import type * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { partsOf } from "../Topic.ts";
import { TopicStore } from "./TopicStore.ts";

/** By the numbers of ntfy: as usual, and without a sound. */
const [USUAL, QUIET] = [3, 2];

const away = (detail: string) => new NotTold({ detail, isFinal: false });

const unknown = () => new NotTold({ detail: "ntfy didn't accept the token, or the topic needs one", isFinal: true });

/** What a server says to a request that it does not take. */
const refuse = (response: HttpClientResponse.HttpClientResponse) => {
  const detail = `ntfy refused the message (status ${response.status})`;
  return Effect.fail(
    HttpClientResponse.matchStatus(response, {
      401: unknown,
      403: unknown,
      429: () => away("ntfy isn't accepting more messages right now"),
      "5xx": () => away(detail),
      orElse: () => new NotTold({ detail, isFinal: true }),
    }),
  );
};

/**
 * One message for each thread on a topic of ntfy, by an ID that Loft gives it. A server or an app of ntfy that does not
 * know such IDs yet shows each change as a message of its own, and keeps it.
 */
export const makeChannel = Effect.fn("makeChannel")(function* () {
  const store = yield* TopicStore;
  const keychain = yield* Keychain;
  const http = yield* HttpClient.HttpClient;
  const random = yield* SecureRandom.SecureRandom;

  const topicNow = Effect.gen(function* () {
    const topic = yield* store.get;
    const parts = topic && partsOf(topic.address);
    if (topic === undefined || parts === undefined) {
      return yield* new NotTold({ detail: "No ntfy topic is set up yet", isFinal: true });
    }
    const token =
      topic.credential === null
        ? undefined
        : (yield* Effect.catchTag(keychain.read(topic.credential), "CredentialMissing", ({ detail }) => away(detail)))
            .token;
    return { ...parts, token };
  });
  const send = Effect.fnUntraced(function* (
    request: HttpClientRequest.HttpClientRequest,
    token: Redacted.Redacted | undefined,
  ) {
    const signed = token === undefined ? request : HttpClientRequest.bearerToken(request, token);
    return yield* Effect.catchTag(http.execute(signed), "HttpClientError", () =>
      away("The ntfy server isn't responding"),
    );
  }, Effect.scoped);

  return {
    title: "ntfy",
    isReady: Effect.map(store.get, (topic) => topic !== undefined),
    tell: Effect.fn("ntfy.tell")(function* ({ title, body, url, isQuiet, before }) {
      const { server, name, token } = yield* topicNow;
      const id = before ?? (yield* Effect.orDie(random.uuidV4()));
      const response = yield* send(
        HttpClientRequest.post(server).pipe(
          HttpClientRequest.bodyJsonUnsafe({
            topic: name,
            title,
            message: body,
            click: url,
            priority: isQuiet ? QUIET : USUAL,
            sequence_id: id,
          }),
        ),
        token,
      );
      return yield* HttpClientResponse.matchStatus(response, {
        "2xx": () => Effect.succeed(id),
        orElse: refuse,
      });
    }),
    takeBack: Effect.fn("ntfy.takeBack")(function* (id) {
      const { server, name, token } = yield* topicNow;
      const response = yield* send(HttpClientRequest.delete(UrlPath.make`${UrlPath.raw(server)}${name}/${id}`), token);
      yield* HttpClientResponse.matchStatus(response, { 429: refuse, "5xx": refuse, orElse: () => Effect.void });
    }),
  } satisfies NotificationChannel;
});
