import { expect, it } from "vite-plus/test";

import { ModelId, modelIdOf, partsOf } from "../src/Model.ts";
import { allowsModel, resolve } from "../src/Settings.ts";

it("says who provides a model, whose own name may have more parts", () => {
  expect(modelIdOf("cpa", "openai/gpt-6")).toBe("cpa/openai/gpt-6");
  expect(partsOf(ModelId.make("cpa/openai/gpt-6"))).toEqual({ provider: "cpa", name: "openai/gpt-6" });
});

it("knows nobody who provides a model whose ID is only a name", () => {
  expect(partsOf(ModelId.make("gpt-6"))).toEqual({ provider: "", name: "gpt-6" });
  const settings = resolve([{ source: { kind: "global", id: "", name: "" }, settings: { providers: { gpt: false } } }]);
  expect(allowsModel(settings, ModelId.make("gpt/6"))).toBe(false);
  // Its last letter is no slash.
  expect(allowsModel(settings, ModelId.make("gpt6"))).toBe(true);
});
