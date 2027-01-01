import { ModelId } from "@loft/domain/Model";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import type { FileSettings } from "./FileSettings.ts";
import type { Settings } from "./Settings.ts";
import { changedBy, changeOf, SettingsChange, withSaid } from "./SettingsChange.ts";

const decodeChange = Schema.decodeSync(SettingsChange);
const encodeChange = Schema.encodeSync(SettingsChange);

type Values = Readonly<Record<string, unknown>>;
const SHOWN: Settings = {
  instructions: "Be brief.",
  settleAfterDays: 7,
  providers: { openai: false, cpa: true },
  equipment: { "mcp/tracker": "on", "mcp/search": "demand" },
  files: { keepDays: 30 },
};

it("says only what a person has changed, name by name where settings have names", () => {
  const { instructions: _gone, ...rest } = SHOWN;
  const wanted: Settings = {
    ...rest,
    settleAfterDays: 14,
    effort: "low",
    providers: { cpa: true, local: true },
  };
  expect(changeOf(SHOWN, wanted)).toEqual({
    instructions: null,
    settleAfterDays: 14,
    effort: "low",
    providers: { openai: null, local: true },
  });
  expect(changeOf(SHOWN, { ...SHOWN, equipment: { "mcp/search": "demand", "mcp/tracker": "on" } })).toEqual({});
});

/** To say nothing by an empty list is to say nothing. */
const plain = ({ mains: _mains, ...settings }: Settings): Settings => settings;

it("has what was wanted come out, whatever was shown", () => {
  const all: ReadonlyArray<Settings> = [
    {},
    SHOWN,
    { providers: { openai: true }, mains: {} },
    {
      model: ModelId.make("cpa/opus"),
      files: { keepDays: 1, copyUpToMb: 3 },
      handoverOptions: { "handover/summary": { model: ModelId.make("m") } },
    },
  ];
  for (const shown of all) {
    for (const wanted of all) {
      expect(plain(changedBy(shown, changeOf(shown, wanted)))).toEqual(plain(wanted));
    }
  }
});

it("says something of a setting, or nothing any more, and keeps all else that there is", () => {
  expect(withSaid(SHOWN, { settleAfterDays: 0, effort: "low" })).toEqual({
    ...SHOWN,
    settleAfterDays: 0,
    effort: "low",
  });
  // By all of these a place says nothing.
  const nothing = { instructions: "", settleAfterDays: undefined, providers: {} };
  expect(withSaid(SHOWN, nothing)).toEqual({ equipment: SHOWN.equipment, files: SHOWN.files });
  // The same for what a setting has of several, also for what this version knows nothing of.
  const files = { keepDays: 30, copyUpToMb: 3, later: true };
  expect(withSaid<FileSettings>(files, { keepDays: undefined })).toEqual({ copyUpToMb: 3, later: true });
  // What was there already is not looked at: options of a way may be empty on purpose.
  expect(withSaid<Values>({ one: {}, two: "2" }, { two: undefined })).toEqual({ one: {} });
});

it("leaves alone what somebody else has changed meanwhile", () => {
  const meanwhile = changedBy(SHOWN, { effort: "low", equipment: { "mcp/tracker": null, "skill/review": "on" } });
  const mine = changeOf(SHOWN, {
    ...SHOWN,
    settleAfterDays: 14,
    equipment: { ...SHOWN.equipment, "mcp/search": "off" },
  });
  expect(changedBy(meanwhile, mine)).toEqual({
    ...SHOWN,
    settleAfterDays: 14,
    effort: "low",
    equipment: { "mcp/search": "off", "skill/review": "on" },
  });
});

it("changes one number for environments or files, and leaves the others as somebody else has them now", () => {
  const shown: Settings = { machines: { coolAfterMinutes: 15, deleteAfterDays: 9 }, files: { keepDays: 30 } };
  const mine = changeOf(shown, {
    machines: { coolAfterMinutes: 15, atOnce: 5 },
    files: { keepDays: 30, copyUpToMb: 3 },
  });
  expect(mine).toEqual({ machines: { deleteAfterDays: null, atOnce: 5 }, files: { copyUpToMb: 3 } });
  const meanwhile: Settings = { machines: { coolAfterMinutes: 60, deleteAfterDays: 9 }, files: { keepDays: 7 } };
  expect(changedBy(meanwhile, mine)).toEqual({
    machines: { coolAfterMinutes: 60, atOnce: 5 },
    files: { keepDays: 7, copyUpToMb: 3 },
  });
  // It is sent as it is, and the last number that goes takes the setting along.
  expect(decodeChange(encodeChange(mine))).toEqual(mine);
  expect(changedBy({ files: { keepDays: 7 } }, { files: { keepDays: null } })).toEqual({});
});

it("removes inherited backups without overwriting a concurrent change to the limit", () => {
  const change = decodeChange(encodeChange(changeOf({}, { failover: { profiles: [] } })));
  const settings = { failover: { maxFailoversPerTurn: 1 } };
  expect(changedBy(settings, change)).toEqual({ failover: { profiles: [], maxFailoversPerTurn: 1 } });
});

it("can override the failover delay with zero and reset it without losing other changes", () => {
  const immediate = { failover: { delaySeconds: 0 } };
  const settings = { failover: { maxFailoversPerTurn: 1 } };
  const updated = changedBy(settings, decodeChange(encodeChange(changeOf({}, immediate))));
  expect(updated).toEqual({ failover: { maxFailoversPerTurn: 1, delaySeconds: 0 } });
  expect(changedBy(updated, decodeChange(encodeChange(changeOf(immediate, {}))))).toEqual(settings);
});
