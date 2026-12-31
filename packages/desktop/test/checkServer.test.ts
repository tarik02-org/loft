import { serveHere } from "@loft/utils/testing/serveHere";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { describe, expect, it } from "@effect/vitest";

import { checkServer, keepsClear } from "../src/checkServer.ts";
import { connectionProblem, pageProblem } from "../src/ServerProblem.ts";

const ask = (origin: string) =>
  checkServer(origin).pipe(
    Effect.match({ onFailure: ({ reason }) => reason, onSuccess: () => "fine" }),
    Effect.provide(FetchHttpClient.layer),
  );

/** What is said of a server that answers so where Loft tells how it is, and is something else otherwise. */
const checked = (health: HttpServerResponse.HttpServerResponse) =>
  serveHere(
    Effect.map(HttpServerRequest.HttpServerRequest, ({ url }) =>
      url === "/api/health" ? health : HttpServerResponse.text("<!doctype html>"),
    ),
  ).pipe(Effect.flatMap(ask), Effect.scoped);

describe("a server that is asked", () => {
  it.live("is Loft if it says that it is ready", () =>
    Effect.gen(function* () {
      expect(yield* checked(HttpServerResponse.jsonUnsafe({ status: "ready" }))).toBe("fine");
    }),
  );

  it.live("is Loft without its database if it says so", () =>
    Effect.gen(function* () {
      const response = HttpServerResponse.jsonUnsafe({ status: "unavailable" }, { status: 503 });
      expect(yield* checked(response)).toBe("notReady");
    }),
  );

  it.live("is something else, or an old Loft, if it does not know the question", () =>
    Effect.gen(function* () {
      expect(yield* checked(HttpServerResponse.empty({ status: 404 }))).toBe("notLoft");
      // What has a page for every address.
      expect(yield* checked(HttpServerResponse.text("<!doctype html>"))).toBe("notLoft");
      expect(yield* checked(HttpServerResponse.jsonUnsafe({ status: "UP" }))).toBe("notLoft");
    }),
  );

  it.live("cannot be reached if only a proxy answers", () =>
    Effect.gen(function* () {
      expect(yield* checked(HttpServerResponse.text("Bad gateway", { status: 502 }))).toBe("unreachable");
    }),
  );

  it.live("is not followed to another address", () =>
    Effect.gen(function* () {
      const followed = Effect.gen(function* () {
        const other = yield* serveHere(Effect.succeed(HttpServerResponse.jsonUnsafe({ status: "ready" })));
        return yield* ask(yield* serveHere(Effect.succeed(HttpServerResponse.redirect(`${other}/api/health`))));
      });
      expect(yield* Effect.scoped(followed)).not.toBe("fine");
    }),
  );

  it.live("cannot be reached if nothing is there", () =>
    Effect.gen(function* () {
      // The port of discarding, where nothing listens.
      expect(yield* ask("http://127.0.0.1:9")).toBe("unreachable");
    }),
  );
});

const cleared = (page: HttpServerResponse.HttpServerResponse) =>
  serveHere(Effect.succeed(page)).pipe(
    Effect.flatMap(keepsClear),
    Effect.provide(FetchHttpClient.layer),
    Effect.scoped,
  );

it.live("tells an app that keeps clear of the buttons of a window from one that does not", () =>
  Effect.gen(function* () {
    const head = '<meta name="loft-title-bar" content="app" />';
    expect(yield* cleared(HttpServerResponse.text(`<!doctype html><head>${head}</head>`))).toBe(true);
    expect(yield* cleared(HttpServerResponse.text("<!doctype html><head></head>"))).toBe(false);
    expect(yield* cleared(HttpServerResponse.empty({ status: 500 }))).toBe(false);
  }),
);

describe("what Chromium says", () => {
  it.each([
    ["net::ERR_CERT_AUTHORITY_INVALID", "certificate", "ERR_CERT_AUTHORITY_INVALID"],
    ["ERR_CERT_DATE_INVALID", "certificate", "ERR_CERT_DATE_INVALID"],
    ["Error: net::ERR_SSL_PROTOCOL_ERROR", "certificate", "ERR_SSL_PROTOCOL_ERROR"],
    ["net::ERR_NAME_NOT_RESOLVED", "unreachable", "ERR_NAME_NOT_RESOLVED"],
    ["ERR_CONNECTION_REFUSED", "unreachable", "ERR_CONNECTION_REFUSED"],
    ["ERR_INTERNET_DISCONNECTED", "unreachable", "ERR_INTERNET_DISCONNECTED"],
  ])("%s", (said, reason, detail) => {
    const { reason: told, detail: exactly } = connectionProblem(said);
    expect([told, exactly]).toEqual([reason, detail]);
  });
});

it("takes a page for the app unless its status says otherwise", () => {
  expect(pageProblem(200)).toBeUndefined();
  expect(pageProblem(304)).toBeUndefined();
  expect(pageProblem(404)?.reason).toBe("notLoft");
  expect(pageProblem(502)?.reason).toBe("unreachable");
});
