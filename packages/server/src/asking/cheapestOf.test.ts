import { EngineId } from "@loft/domain/Engine";
import { ModelId, NOTHING_KNOWN } from "@loft/domain/Model";
import type { Model } from "@loft/domain/Model";
import { expect, it } from "@effect/vitest";

import { cheapestOf } from "./cheapestOf.ts";

const modelOf = (
  id: string,
  input: number | null,
  more: Partial<Model> = {},
  window: number | null = 200_000,
): Model => ({
  id: ModelId.make(id),
  engine: EngineId.make("rowing"),
  name: id,
  vendor: "",
  provider: "",
  efforts: [],
  defaultEffort: "off",
  superseded: false,
  facts: {
    ...NOTHING_KNOWN,
    window,
    price: input === null ? null : { input, output: 0, cacheRead: 0, cacheWrite: 0, tiers: [] },
  },
  ...more,
});
const USED = ModelId.make("pier/dear");

it("is the cheapest of those whose price is known", () => {
  const all = [modelOf("pier/dear", 50), modelOf("pier/cheap", 1), modelOf("pier/unknown", null)];
  expect(cheapestOf(all, undefined)?.id).toBe("pier/cheap");
  expect(cheapestOf([modelOf("pier/unknown", null)], undefined)).toBeUndefined();
});

it("is none that a newer one takes the place of, and none without room for a long conversation", () => {
  const all = [
    modelOf("pier/old", 1, { superseded: true }),
    modelOf("pier/narrow", 2, {}, 8000),
    modelOf("pier/nobody-knows-how-wide", 3, {}, null),
    modelOf("pier/fit", 4),
  ];
  expect(cheapestOf(all, undefined)?.id).toBe("pier/fit");
});

it("is of the provider that a thread uses, so that no other one sees what is said there", () => {
  const all = [modelOf("pier/dear", 50), modelOf("quay/cheap", 1)];
  expect(cheapestOf(all, USED)?.id).toBe("pier/dear");
  expect(cheapestOf([modelOf("quay/cheap", 1)], USED)).toBeUndefined();
  expect(cheapestOf(all, undefined)?.id).toBe("quay/cheap");
});
