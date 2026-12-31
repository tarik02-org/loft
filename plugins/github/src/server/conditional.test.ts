import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import type * as Scope from "effect/Scope";
import { expect, it } from "@effect/vitest";

import { conditional } from "./conditional.ts";

/** A server that names each version of what it has, without a word on who may see it. */
const serving = Effect.fnUntraced(function* (options?: Parameters<typeof conditional>[0]) {
  const state = { version: 1, known: "etag" as "etag" | "last-modified" | "nothing" };
  const answered: Array<string> = [];
  /** The requests that asked only for what is new. */
  const asking: Array<string> = [];
  yield* (yield* HttpServer.HttpServer).serve(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const { headers, method, url } = request;
      const mark = `v${state.version}`;
      const isSame = headers["if-none-match"] === mark || headers["if-modified-since"] === mark;
      if (headers["if-none-match"] !== undefined || headers["if-modified-since"] !== undefined) {
        asking.push(`${method} ${url}`);
      }
      const said = {
        ...(state.known === "nothing" ? {} : { [state.known]: mark }),
        "x-left": String(answered.length),
      };
      const status = method === "GET" && isSame ? 304 : 200;
      answered.push(`${method} ${url} ${status}`);
      return status === 304
        ? HttpServerResponse.empty({ status, headers: said })
        : HttpServerResponse.text(`${mark} ${url} for ${headers["authorization"]}`, {
            headers: { ...said, link: "<next>" },
          });
    }),
  );
  const client = (yield* HttpClient.HttpClient).pipe(conditional(options));
  const ask = Effect.fnUntraced(function* (path: string, token?: string, method: "GET" | "POST" = "GET") {
    const request = HttpClientRequest.make(method)(path);
    const response = yield* client.execute(
      token === undefined ? request : HttpClientRequest.bearerToken(request, token),
    );
    const { status, headers } = response;
    return { status, text: yield* response.text, link: headers["link"], left: headers["x-left"] };
  });
  return { state, answered, asking, ask };
});
const run = <A, E>(effect: Effect.Effect<A, E, HttpClient.HttpClient | HttpServer.HttpServer | Scope.Scope>) =>
  Effect.scoped(Effect.provide(effect, NodeHttpServer.layerTest));

it.live("gives what it kept where the host says that it still holds, and what is new otherwise", () =>
  Effect.gen(function* () {
    for (const known of ["etag", "last-modified"] as const) {
      const seen = yield* run(
        Effect.gen(function* () {
          const { state, answered, ask } = yield* serving();
          state.known = known;
          const first = yield* ask("/a", "ann");
          const same = yield* ask("/a", "ann");
          const again = yield* ask("/a", "ann");
          state.version = 2;
          const changed = yield* ask("/a", "ann");
          yield* ask("/a", "ann");
          return { first, same, again, changed, answered };
        }),
      );
      expect(seen.first).toEqual({ status: 200, text: "v1 /a for Bearer ann", link: "<next>", left: "0" });
      // What the host says with the short answer counts, such as how much is left.
      expect(seen.same).toEqual({ ...seen.first, left: "1" });
      expect(seen.again).toEqual({ ...seen.first, left: "2" });
      expect(seen.changed.text).toBe("v2 /a for Bearer ann");
      expect(seen.answered).toEqual(["GET /a 200", "GET /a 304", "GET /a 304", "GET /a 200", "GET /a 304"]);
    }
  }),
);

it.live("never gives one account what another was answered, nor one address that of another", () =>
  Effect.gen(function* () {
    const seen = yield* run(
      Effect.gen(function* () {
        const { answered, ask } = yield* serving();
        const texts = [];
        for (const [path, token] of [
          ["/a", "ann"],
          ["/a", "bob"],
          ["/a?page=2", "ann"],
          ["/a", "ann"],
          ["/a", "bob"],
        ] as const) {
          texts.push((yield* ask(path, token)).text);
        }
        return { texts, answered };
      }),
    );
    expect(seen.texts).toEqual([
      "v1 /a for Bearer ann",
      "v1 /a for Bearer bob",
      "v1 /a?page=2 for Bearer ann",
      "v1 /a for Bearer ann",
      "v1 /a for Bearer bob",
    ]);
    expect(seen.answered.filter((one) => one.endsWith("304"))).toHaveLength(2);
  }),
);

it.live("keeps nothing of changes, of requests that do not sign in, and of what the host has no name for", () =>
  Effect.gen(function* () {
    const seen = yield* run(
      Effect.gen(function* () {
        const { state, asking, ask } = yield* serving();
        const marks: Array<string | undefined> = [];
        /** Twice, with something new there the second time. */
        const twice = Effect.fnUntraced(function* (...asked: Parameters<typeof ask>) {
          for (const version of [1, 2]) {
            state.version = version;
            marks.push((yield* ask(...asked)).text.split(" ")[0]);
          }
        });
        yield* twice("/a", "ann", "POST");
        yield* twice("/b");
        state.known = "nothing";
        yield* twice("/c", "ann");
        return { marks, asking };
      }),
    );
    expect(seen).toEqual({ marks: ["v1", "v2", "v1", "v2", "v1", "v2"], asking: [] });
  }),
);

it.live("keeps only so much, and lets go of what was not needed for longest", () =>
  Effect.gen(function* () {
    const answered = yield* run(
      Effect.gen(function* () {
        // Each answer has twenty characters.
        const { answered: all, ask } = yield* serving({ most: 45 });
        for (const path of ["/a", "/b", "/a", "/c", "/a", "/b"]) {
          yield* ask(path, "ann");
        }
        return all;
      }),
    );
    expect(answered).toEqual(["GET /a 200", "GET /b 200", "GET /a 304", "GET /c 200", "GET /a 304", "GET /b 200"]);
  }),
);
