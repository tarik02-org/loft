import { EngineId } from "@loft/domain/Engine";
import { ModelId, NOTHING_KNOWN } from "@loft/domain/Model";
import type { Model } from "@loft/domain/Model";
import { layersOf, resolve } from "@loft/domain/Settings";
import { expect, it } from "vite-plus/test";

import { forbiddenBy } from "#/models/forbidden.ts";

const modelOf = (provider: string, name: string, made?: string): Model => ({
  id: ModelId.make(`${provider}/${name}`),
  engine: EngineId.make("pi"),
  name,
  vendor: "Maker",
  provider,
  efforts: ["off"],
  defaultEffort: "off",
  superseded: false,
  facts: NOTHING_KNOWN,
  ...(made === undefined ? {} : { made: ModelId.make(made) }),
});
const [here, away, twice, again] = [
  modelOf("own", "here"),
  modelOf("own", "away"),
  modelOf("own", "both", "maker/both"),
  modelOf("other", "both", "maker/both"),
];
const work = {
  id: "work",
  name: "Work",
  settings: {
    restrictions: [
      { models: away.id, rule: "never" as const, by: { provider: "own" } },
      { models: twice.id, rule: "never" as const, by: { provider: "own" } },
    ],
  },
};

it("names who takes a model away, and none that another provider still has", () => {
  const settings = resolve(layersOf({}, work, []));
  expect(forbiddenBy(settings, [here, away, twice, again], [here, again])).toEqual([
    { model: away, by: "the zone Work" },
  ]);
});

it("says nothing of a model that nobody has forbidden", () => {
  expect(forbiddenBy(resolve([]), [here, away], [here])).toEqual([]);
});
