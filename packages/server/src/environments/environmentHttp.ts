import { connectionFetch } from "@earendil-works/pi-env";
import type { Environment } from "@loft/domain/Environment";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";

import { EnvironmentConnections } from "./EnvironmentConnections.ts";

/** A `fetch` from inside of environments, over the connection there is, until the scope closes. */
export const makeEnvironmentFetch = Effect.fn("makeEnvironmentFetch")(function* () {
  const connections = yield* EnvironmentConnections;
  return Effect.fn("EnvironmentFetch.open")(function* (environment: Environment) {
    const { connection } = yield* connections.opened(environment);
    return yield* Effect.acquireRelease(
      Effect.sync(() => connectionFetch(connection)),
      (opened) =>
        Effect.sync(() => {
          opened.close();
        }),
    );
  });
});

/** The same as a client for HTTP. */
export const makeEnvironmentHttp = Effect.fn("makeEnvironmentHttp")(function* () {
  const open = yield* makeEnvironmentFetch();
  return Effect.fn("EnvironmentHttp.open")(function* (environment: Environment) {
    const machine = yield* open(environment);
    return yield* HttpClient.HttpClient.pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.map(
        HttpClient.transformResponse(
          Effect.provideService(FetchHttpClient.Fetch, (input, init) => machine.fetch(input, init)),
        ),
      ),
    );
  });
});
