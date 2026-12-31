import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, it } from "@effect/vitest";

import { readOptions } from "./Engine.ts";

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
