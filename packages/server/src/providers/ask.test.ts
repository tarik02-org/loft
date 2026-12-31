import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { expect, it } from "@effect/vitest";

import { listModels } from "./ask.ts";

/** What Node's `fetch` fails with: why is in the cause alone. */
const notFetched = (code: string, message: string) =>
  new TypeError("fetch failed", { cause: Object.assign(new Error(message), { code }) });

// As Node.js 26 says it, tried with such hosts.
it.live.each([
  ["ENOTFOUND", "getaddrinfo ENOTFOUND llm.invalid", "this host doesn't exist"],
  ["EAI_AGAIN", "getaddrinfo EAI_AGAIN llm.invalid", "this host doesn't exist"],
  ["ECONNREFUSED", "connect ECONNREFUSED 127.0.0.1:50941", "nothing is listening at that address"],
  [
    "DEPTH_ZERO_SELF_SIGNED_CERT",
    "self-signed certificate; if the root CA is installed locally, try running Node.js with --use-system-ca",
    "Loft's server doesn't trust its certificate",
  ],
  ["UND_ERR_SOCKET", "other side closed", "it closed the connection"],
  ["ECONNRESET", "read ECONNRESET", "it closed the connection"],
  ["EHOSTUNREACH", "connect EHOSTUNREACH 10.0.0.1:443", "it can't be reached"],
] as const)("says of a service that fails with %s what a person can look at", ([code, message, said]) =>
  Effect.gen(function* () {
    const problem = yield* Effect.flip(
      listModels({ baseUrl: "https://llm.invalid", key: null, headers: {} }, null),
    ).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, () => Promise.reject(notFetched(code, message))),
    );
    expect(problem.detail).toBe(said);
  }),
);

it.live("does not read an answer without an end", () =>
  Effect.gen(function* () {
    let isLetGo = false;
    const endless = () =>
      new Response(
        new ReadableStream({
          pull: (controller) => {
            controller.enqueue(new Uint8Array(1_000_000).fill(32));
          },
          cancel: () => {
            isLetGo = true;
          },
        }),
      );
    const problem = yield* Effect.flip(
      listModels({ baseUrl: "https://llm.invalid", key: null, headers: {} }, null),
    ).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, () => Promise.resolve(endless())),
    );
    expect(problem.detail).toBe("its answer never ended. Is the address right?");
    expect(isLetGo).toBe(true);
  }),
);
