import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { makeBuckets } from "../src/server/bucketStore.ts";
import { SECRET } from "./s3Here.ts";

const brokenOff = () => {
  const reset = Object.assign(new Error(`Stream closed with error code NGHTTP2_ENHANCE_YOUR_CALM, sent ${SECRET}`), {
    code: "ERR_HTTP2_STREAM_ERROR",
  });
  return new TypeError("fetch failed", { cause: reset });
};

it.live("says that the connection failed, and keeps what broke it for the log, without the key", () =>
  Effect.gen(function* () {
    const kind = yield* makeBuckets();
    const store = yield* kind.open(
      { endpoint: "https://s3.test", region: "auto", bucket: "box", prefix: "" },
      Effect.succeed({ username: "AKID", token: Redacted.make(SECRET) }),
    );

    const problem = yield* Effect.flip(store.put("part", new Uint8Array(1)));

    expect(problem).toMatchObject({
      reason: { _tag: "Unavailable" },
      detail: "The connection to the bucket box failed",
      cause: { message: expect.stringMatching(/fetch failed.*ERR_HTTP2_STREAM_ERROR.*NGHTTP2_ENHANCE_YOUR_CALM/) },
    });
    expect(JSON.stringify(problem.cause)).not.toContain(SECRET);
  }).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.Fetch, () => Promise.reject(brokenOff())),
  ),
);
