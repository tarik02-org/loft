import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, it } from "@effect/vitest";

import { providerFailure, readOptions } from "./Engine.ts";

const read = readOptions(
  Schema.Struct({
    retries: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 20 }))),
    cache: Schema.optionalKey(Schema.Literals(["none", "short"])),
  }),
);

it.live("goes by all options that fit, whatever has become of the others", () =>
  Effect.gen(function* () {
    expect(yield* read({ retries: 5, cache: "short" })).toEqual({ retries: 5, cache: "short" });
    // Of a version that had another choice, and one that had an option more.
    expect(yield* read({ retries: 5, cache: "long" })).toEqual({ retries: 5 });
    expect(yield* read({ retries: 5, gone: true })).toEqual({ retries: 5 });
    expect(yield* read({})).toEqual({});
  }),
);

it.each<readonly [string, string | undefined]>([
  ["HTTP 502 Bad Gateway", "transient"],
  ["503: unavailable", "transient"],
  ["API Error: 504 Gateway timeout", "transient"],
  ["stream disconnected before completion", "transient"],
  ['503: {"error":{"code":"auth_unavailable"}}', "auth"],
  ["auth_unavailable: no auth available (last upstream error: server_is_overloaded: Busy)", "transient"],
  ["401 Unauthorized", "auth"],
  ["403 Forbidden", "auth"],
  ["429 Too many requests", "rate_limit"],
  ["529 overloaded", "overloaded"],
  ["402 Payment required", "quota"],
  ["400: invalid request (expected 503)", "prompt"],
  ["400: context_length_exceeded", "context_length"],
  ["stop_thread", "cancelled"],
  ["tool error: HTTP 429", "tool"],
  ["unknown error", undefined],
])("classifies a failure without a separate status: %s", (error, failureKind) => {
  expect(providerFailure(error).failureKind).toBe(failureKind);
});
