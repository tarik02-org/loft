import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import { expect, it } from "@effect/vitest";
import { serveHere } from "@loft/utils/testing/serveHere";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Tracer from "effect/Tracer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { makeBuckets } from "../src/server/bucketStore.ts";
import { makeS3 } from "../src/testing/s3Server.ts";
import { SECRET } from "./s3Here.ts";

const openedAt = Effect.fnUntraced(function* (endpoint: string) {
  const kind = yield* makeBuckets();
  return yield* kind.open(
    { endpoint, region: "auto", bucket: "box", prefix: "loft/" },
    Effect.succeed({ username: "AKID", token: Redacted.make(SECRET) }),
  );
});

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

it.live("lets others write and read one object each by an address, and only the bytes that it is for", () =>
  Effect.gen(function* () {
    const { objects, answer } = makeS3();
    const { direct } = yield* openedAt(yield* serveHere(answer));
    const { toPut, toGet, measure } = yield* Effect.orDie(Effect.fromNullishOr(direct));
    const bytes = new Uint8Array([1, 2, 3]);
    const sha256 = "039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81";

    const putting = yield* toPut("some/part", { size: 3, sha256 });
    const send = (body: Uint8Array<ArrayBuffer>) =>
      Effect.promise(() => fetch(Redacted.value(putting.url), { method: "PUT", headers: putting.headers, body }));
    expect((yield* send(new Uint8Array([1, 2, 4]))).status).toBe(400);
    expect(objects.size).toBe(0);
    expect((yield* send(bytes)).status).toBe(200);
    expect([...objects.keys()]).toEqual(["loft/some/part"]);
    expect(yield* measure("some/part")).toEqual({ size: 3, sha256 });
    const getting = yield* toGet("some/part");
    const got = yield* Effect.promise(async () =>
      (await fetch(Redacted.value(getting.url), { headers: getting.headers })).arrayBuffer(),
    );
    expect(new Uint8Array(got)).toEqual(bytes);

    for (const { url } of [putting, getting]) {
      const said = new URL(Redacted.value(url)).searchParams;
      expect(said.get("X-Amz-Expires")).toBe("300");
      expect(Redacted.value(url)).not.toContain(SECRET);
    }
    expect(new URL(Redacted.value(putting.url)).searchParams.get("X-Amz-SignedHeaders")).toBe(
      "content-length;host;x-amz-checksum-sha256",
    );
  }).pipe(Effect.provide(NodeHttpClient.layerUndici)),
);

it.live("has nobody write by an address where a store takes other bytes, or is silent of what it has", () =>
  Effect.gen(function* () {
    const spans: Array<Tracer.Span> = [];
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        spans.push(span);
        return span;
      },
    });
    const stores = [makeS3(), makeS3(undefined, undefined, undefined, false), makeS3((bytes) => bytes.slice(1))];
    const held = yield* Effect.forEach(stores, ({ answer }) =>
      Effect.gen(function* () {
        const { direct } = yield* openedAt(yield* serveHere(answer));
        return yield* (yield* Effect.orDie(Effect.fromNullishOr(direct))).holds("machines/one/check");
      }),
    ).pipe(Effect.withTracer(tracer));
    expect(held).toEqual([true, false, false]);
    expect(stores.map(({ objects }) => objects.size)).toEqual([0, 0, 0]);
    // The service here is not ours.
    const own = spans.filter(({ kind }) => kind !== "server");
    const told = own.map(({ name, attributes }) => `${name} ${JSON.stringify([...attributes])}`).join("\n");
    expect(told).toContain("machines/one/check");
    expect(told).not.toContain("X-Amz-Signature");
  }).pipe(Effect.provide(NodeHttpClient.layerUndici)),
);
