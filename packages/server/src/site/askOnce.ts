import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import type { HttpClientError } from "effect/http/HttpClientError";
import type { HttpClientRequest } from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

/**
 * For requests with a secret. A redirect is not followed: it could take the secret somewhere else. It is a client of its
 * own, as a layer is built once for all who use it, and whoever is first would decide about redirects.
 */
export const NoRedirects = Layer.provide(
  Layer.fresh(FetchHttpClient.layer),
  Layer.succeed(FetchHttpClient.RequestInit, { redirect: "manual" }),
);

/** More than any service has to say, and little enough for the server's memory. */
const MOST_BYTES = 10_000_000;

/** Never with the request, which has the secrets. `cause` is what the network said. */
export class NotAnswered extends Schema.TaggedError<NotAnswered>()("NotAnswered", {
  why: Schema.Literals(["time", "size", "network"]),
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

/** Asks a service once, and reads all of its answer, whatever its status is. */
export const askOnce = Effect.fn("askOnce")(function* (request: HttpClientRequest, patience: Duration.Duration) {
  const http = yield* HttpClient.HttpClient;
  return yield* Effect.gen(function* () {
    const response = yield* http.execute(request);
    const text = yield* HttpClientResponse.stream(Effect.succeed(response)).pipe(
      // Of a question by HEAD, or a refusal without a word.
      Stream.catchReason("HttpClientError", "EmptyBodyError", () => Stream.empty),
      Stream.limitBytes<HttpClientError | NotAnswered, never>(MOST_BYTES, () =>
        Stream.fail(new NotAnswered({ why: "size" })),
      ),
      Stream.decodeText(),
      Stream.mkString,
    );
    return { response, status: response.status, text };
  }).pipe(
    Effect.timeout(patience),
    Effect.catchTags({
      TimeoutError: () => Effect.fail(new NotAnswered({ why: "time" })),
      HttpClientError: ({ reason }) => Effect.fail(new NotAnswered({ why: "network", cause: reason.cause })),
    }),
  );
});
