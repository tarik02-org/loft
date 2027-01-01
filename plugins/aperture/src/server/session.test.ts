import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { iconOf, keepOpen, pictureOf } from "./session.ts";

const SESSION = { url: "https://aperture.example/sessions/one", token: Redacted.make("a-token") };

const answering = (status: number) =>
  Effect.provideService(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(status === 204 ? null : "No such tab", { status, headers: { "content-type": "image/png" } }),
        ),
      ),
    ),
  );

const refused = (status: number) => Effect.flip(pictureOf(SESSION, 1)).pipe(answering(status));

it.effect("tells a tab that is gone from one that nobody may see, and from a browser that is not well", () =>
  Effect.gen(function* () {
    expect(yield* refused(404)).toMatchObject({
      reason: { _tag: "Missing" },
      detail: "The browser answered 404: No such tab",
    });
    expect(yield* refused(403)).toMatchObject({ reason: { _tag: "Forbidden" } });
    expect(yield* refused(502)).toMatchObject({ reason: { _tag: "Unavailable" } });
  }),
);

it.effect("takes the picture of a refusal for no icon", () =>
  Effect.gen(function* () {
    expect(yield* iconOf(SESSION, 1).pipe(answering(200))).toMatchObject({ type: "image/png" });
    expect(yield* iconOf(SESSION, 1).pipe(answering(404))).toBeNull();
  }),
);

it.effect("fails when the browser refuses to keep a tab open", () =>
  Effect.gen(function* () {
    yield* keepOpen(SESSION, 1).pipe(answering(204));
    expect(yield* Effect.flip(keepOpen(SESSION, 1)).pipe(answering(502))).toMatchObject({
      reason: { _tag: "Unavailable" },
      detail: "The browser answered 502: No such tab",
    });
  }),
);
