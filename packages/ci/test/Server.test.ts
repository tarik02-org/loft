import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as Server from "../src/Server.ts";

/** Tries a program over an HTTP that answers so, and tells of what it was asked. */
const trying = Effect.fnUntraced(function* (script: string, statusOf: (path: string, asked: number) => number) {
  const asked: Array<string> = [];
  const client = HttpClient.make((request, url) =>
    Effect.sync(() => {
      asked.push(url.pathname);
      const response = new Response(null, { status: statusOf(url.pathname, asked.length) });
      return HttpClientResponse.fromWeb(request, response);
    }),
  );
  yield* Server.tryOut(process.execPath, ["--eval", script]).pipe(
    Effect.provide(Layer.merge(NodeServices.layer, Layer.succeed(HttpClient.HttpClient, client))),
  );
  return asked;
});
/** It is there until somebody stops it. */
const STAYS = "setInterval(() => undefined, 1000)";

it.live("waits until a server is well, and looks for its page and its documentation", () =>
  Effect.gen(function* () {
    const asked = yield* trying(STAYS, (_path, count) => (count < 3 ? 503 : 200));
    expect(asked).toEqual(["/api/health", "/api/health", "/api/health", "/", "/docs/guide/first-steps"]);
  }),
);

it.live("says that a server ended, or that it lacks a page", () =>
  Effect.gen(function* () {
    const ended = yield* Effect.flip(trying("process.exit(3)", () => 503));
    expect(ended.message).toBe("The server ended with 3");
    for (const page of ["/", "/docs/guide/first-steps"]) {
      const pageless = yield* Effect.flip(trying(STAYS, (path) => (path === page ? 404 : 200)));
      expect(pageless.message).toContain(`The server has no page at ${page}:`);
    }
  }),
);
