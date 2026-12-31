import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { forgetKept, kindOf } from "#/connection/kept.ts";
import { runIn } from "#/connection/place.ts";
import { placeOf } from "#/testing/place.ts";

const Boat = Schema.Struct({ name: Schema.String, length: Schema.Finite });

it.effect("keeps what an update of Loft reads as before, and forgets a kind alone that has another form", () =>
  Effect.gen(function* () {
    runIn(placeOf());
    yield* kindOf("boats", Boat).set("one", { name: "Gull", length: 7 });
    yield* kindOf("crews", Schema.Array(Schema.String)).set("one", ["Mira"]);
    // The same in the code of another version.
    const same = kindOf("boats", Schema.Struct({ name: Schema.String, length: Schema.Finite }));
    expect(yield* same.get("one")).toEqual({ name: "Gull", length: 7 });
    // It could be decoded, and nobody would know that the server has a harbour for it.
    const next = kindOf("boats", Schema.Struct({ ...Boat.fields, harbour: Schema.optionalKey(Schema.String) }));
    expect(yield* next.get("one")).toBeUndefined();
    expect(yield* kindOf("crews", Schema.Array(Schema.String)).get("one")).toEqual(["Mira"]);
    yield* forgetKept;
    expect(yield* same.get("one")).toBeUndefined();
  }),
);

it.effect("keeps the others where one does not fit, and what that one was", () =>
  Effect.gen(function* () {
    runIn(placeOf());
    const boats = kindOf("boats", Boat);
    yield* boats.set("one", { name: "Gull", length: 7 });
    const all = [
      boats.set("one", { name: "Gull", length: Number.NaN }),
      boats.set("two", { name: "Tern", length: 9 }),
      kindOf("crews", Schema.Array(Schema.String)).set("one", ["Mira"]),
    ];
    // As they are written together, when the page may be gone in a moment.
    yield* Effect.all(all, { concurrency: "unbounded", discard: true });
    expect(yield* boats.get("one")).toEqual({ name: "Gull", length: 7 });
    expect(yield* boats.get("two")).toEqual({ name: "Tern", length: 9 });
    expect(yield* kindOf("crews", Schema.Array(Schema.String)).get("one")).toEqual(["Mira"]);
  }),
);
