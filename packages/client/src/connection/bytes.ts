import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";

import { noteStatus, toServer } from "#/connection/client.ts";

const http = Effect.runSync(
  HttpClient.HttpClient.pipe(
    Effect.map((plain) => HttpClient.tap(toServer(plain), ({ status }) => Effect.sync(() => noteStatus(status)))),
    Effect.provide(FetchHttpClient.layer),
  ),
);

/** For the bytes of files, whatever the server answers at a path. */
export const bytesAt = (path: string) => http.get(path);

/** Whether they can be had, without reading them, and without what was kept of an answer before. */
export const firstByteAt = (path: string) =>
  http
    .get(path, { headers: { range: "bytes=0-0" } })
    .pipe(Effect.provideService(FetchHttpClient.RequestInit, { cache: "no-store" }));
