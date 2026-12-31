import { serveHere } from "@loft/utils/testing/serveHere";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { ask } from "../src/server/site.ts";

/** The last two come with the version that is asked about. */
const SENT: ReadonlySet<string> = new Set([
  "host",
  "connection",
  "accept",
  "accept-language",
  "accept-encoding",
  "user-agent",
  "sec-fetch-mode",
  "if-none-match",
  "cache-control",
  "pragma",
]);

it.live("says nothing of who asks, and gets a document again only when it is another one", () =>
  Effect.gen(function* () {
    const asked: Array<HttpServerRequest.HttpServerRequest["headers"]> = [];
    const url = yield* serveHere(
      Effect.gen(function* () {
        const { headers } = yield* HttpServerRequest.HttpServerRequest;
        asked.push(headers);
        return headers["if-none-match"] === '"one"'
          ? HttpServerResponse.empty({ status: 304 })
          : HttpServerResponse.text("{}", { headers: { etag: '"one"' } });
      }),
    );
    const first = yield* ask(url, "/models.json", null);
    const again = yield* ask(url, "/models.json", '"one"');
    expect([first, again]).toEqual([{ text: "{}", version: '"one"' }, undefined]);
    expect(asked.flatMap((headers) => Object.keys(headers)).filter((name) => !SENT.has(name))).toEqual([]);
    expect(new Set(asked.map((headers) => headers["user-agent"]))).toEqual(new Set(["node"]));
  }).pipe(Effect.withSpan("a request of a person"), Effect.provide(FetchHttpClient.layer)),
);

it.live("says in words why a document was not taken", () =>
  Effect.gen(function* () {
    const url = yield* serveHere(Effect.succeed(HttpServerResponse.empty({ status: 503 })));
    const away = yield* Effect.scoped(serveHere(Effect.succeed(HttpServerResponse.empty())));
    const why = [yield* Effect.flip(ask(url, "/a", null)), yield* Effect.flip(ask(away, "/b", null))];
    expect(why.map(({ message }) => message)).toEqual(["/a: it answered 503", "/b: it can't be reached"]);
  }).pipe(Effect.provide(FetchHttpClient.layer)),
);
