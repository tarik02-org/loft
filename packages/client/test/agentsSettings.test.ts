import { EngineId } from "@loft/domain/Engine";
import { ModelId, NOTHING_KNOWN } from "@loft/domain/Model";
import type { Model } from "@loft/domain/Model";
import type { Settings } from "@loft/domain/Settings";
import { resolve } from "@loft/domain/Settings";
import { expect, it } from "vite-plus/test";

import { familiesIn, inOrder, offering, providing, standingOf } from "#/settings/standing.ts";
import { editing } from "#/settings/editing.ts";
import { withOwn } from "#/settings/settingsFor.ts";

const [PI, CLAUDE] = [EngineId.make("pi"), EngineId.make("claude")];
const model = (id: string, engine: EngineId): Model => ({
  id: ModelId.make(id),
  engine,
  name: id,
  vendor: "v",
  provider: "cpa",
  efforts: ["off"],
  defaultEffort: "off",
  superseded: false,
  facts: NOTHING_KNOWN,
});
const ofPi = ["cpa/claude-opus", "cpa/gpt-6", "cpa/deepseek"].map((id) => model(id, PI));
const all = [...ofPi, model("cpa/claude-opus", CLAUDE)];
const saying = (settings: Settings) => withOwn(resolve([]), settings);
const engines = { Claude: { engine: CLAUDE } };
const claude = { which: "Claude", engine: CLAUDE };

it("says of a default that its engine is off and what runs the models now, or that a restriction forbids it", () => {
  expect(standingOf(claude, saying({ engines }), all, [PI, CLAUDE])).toEqual({ _tag: "Fine" });
  expect(standingOf(claude, saying({ engines }), ofPi, [PI])).toEqual({ _tag: "Off", instead: [PI] });
  const only = { models: "Claude", rule: "only", by: { engine: CLAUDE } } as const;
  expect(standingOf(claude, saying({ engines, restrictions: [only] }), ofPi, [PI])).toEqual({
    _tag: "Off",
    instead: [],
  });
  const never = { ...only, rule: "never" } as const;
  expect(standingOf(claude, saying({ engines, restrictions: [never] }), all, [PI, CLAUDE])).toEqual({
    _tag: "Forbidden",
  });
});

it("lists families before models and any other last, and offers what runs some of them", () => {
  expect(familiesIn(all)).toEqual(["Claude", "DeepSeek", "GPT"]);
  expect(inOrder(["*", "cpa/gpt-6", "GPT", "Claude", "GPT"])).toEqual(["Claude", "GPT", "cpa/gpt-6", "*"]);
  expect([...offering("GPT", all)]).toEqual([PI]);
  expect([...offering("*", all)]).toEqual([PI, CLAUDE]);
});

it("says of a default whose provider has none of the models that another one is taken", () => {
  const through = (provider: string) =>
    standingOf({ ...claude, providers: [provider] }, saying({ engines }), all, [PI, CLAUDE]);
  expect(through("cpa")).toEqual({ _tag: "Fine" });
  expect(through("gone")).toEqual({ _tag: "NotThrough", providers: ["gone"] });
  expect(providing("Claude", CLAUDE, all)).toEqual(["cpa"]);
  expect(providing("GPT", CLAUDE, all)).toEqual([]);
});

it("masks a plugin's enforced JSON null without dropping neighbouring local options", () => {
  const stored = { pluginOptions: { mode: "local", other: 1 } };
  const place = editing(stored, [
    {
      source: { kind: "preset", id: "work", name: "Work", enforced: true },
      settings: { pluginOptions: { mode: null } },
    },
  ]);
  expect(place.kept).toEqual({ pluginOptions: { other: 1 } });
  expect(place.editable(stored)).toEqual(place.kept);
});
