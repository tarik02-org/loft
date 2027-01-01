import { ModelId } from "@loft/domain/Model";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { NewProject, Project } from "./Project.ts";
import { SaveZone, Zone } from "./Zone.ts";
import type { FileSettings } from "./FileSettings.ts";
import { GlobalSettings } from "./Settings.ts";
import { changedBy, changeOf, SettingsChange, GlobalSettingsChange, withSaid } from "./SettingsChange.ts";

const decodeChange = Schema.decodeSync(GlobalSettingsChange);
const encodeChange = Schema.encodeSync(GlobalSettingsChange);

type Values = Readonly<Record<string, unknown>>;
const SHOWN: GlobalSettings = {
  instructions: "Be brief.",
  settleAfterDays: 7,
  providers: { openai: false, cpa: true },
  equipment: { "mcp/tracker": "on", "mcp/search": "demand" },
  files: { keepDays: 30 },
};

it("says only what a person has changed, name by name where settings have names", () => {
  const { instructions: _gone, ...rest } = SHOWN;
  const wanted: GlobalSettings = {
    ...rest,
    settleAfterDays: 14,
    effort: "low",
    providers: { cpa: true, local: true },
  };
  expect(changeOf(SHOWN, wanted)).toEqual({
    instructions: null,
    settleAfterDays: 14,
    effort: "low",
    speed: null,
    model: null,
    providers: { openai: null, local: true },
  });
  expect(changeOf(SHOWN, { ...SHOWN, equipment: { "mcp/search": "demand", "mcp/tracker": "on" } })).toEqual({});
});

/** To say nothing by an empty list is to say nothing. */
const plain = ({ mains: _mains, ...settings }: GlobalSettings): GlobalSettings => settings;

it("has what was wanted come out, whatever was shown", () => {
  const all: ReadonlyArray<GlobalSettings> = [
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
  const shown: GlobalSettings = { machines: { coolAfterMinutes: 15, deleteAfterDays: 9 }, files: { keepDays: 30 } };
  const mine = changeOf(shown, {
    machines: { coolAfterMinutes: 15, atOnce: 5 },
    files: { keepDays: 30, copyUpToMb: 3 },
  });
  expect(mine).toEqual({ machines: { deleteAfterDays: null, atOnce: 5 }, files: { copyUpToMb: 3 } });
  const meanwhile: GlobalSettings = { machines: { coolAfterMinutes: 60, deleteAfterDays: 9 }, files: { keepDays: 7 } };
  expect(changedBy(meanwhile, mine)).toEqual({
    machines: { coolAfterMinutes: 60, atOnce: 5 },
    files: { keepDays: 7, copyUpToMb: 3 },
  });
  // It is sent as it is, and the last number that goes takes the setting along.
  expect(decodeChange(encodeChange(mine))).toEqual(mine);
  expect(changedBy({ files: { keepDays: 7 } }, { files: { keepDays: null } })).toEqual({});
});

const newProject = Schema.decodeUnknownOption(NewProject.fields.settings);
const newZone = Schema.decodeUnknownOption(SaveZone.fields.settings);
const patch = Schema.decodeUnknownOption(SettingsChange);
const storedZone = Schema.decodeSync(Zone.fields.settings);
const storedProject = Schema.decodeSync(Project.fields.settings);
const storedGlobal = Schema.decodeSync(GlobalSettings);

it.each([{ files: { keepDays: 2 } }, { updates: { kinds: {} } }])(
  "refuses global fields on both creation and changes below Everywhere: %o",
  (global) => {
    const settings = { ...global, isQuiet: true };
    for (const write of [newProject, newZone, patch]) {
      expect(write(settings)._tag).toBe("None");
    }
    expect(storedGlobal(settings)).toEqual(settings);
    expect(decodeChange(settings)).toEqual(settings);
    expect(storedZone(settings)).toEqual({ isQuiet: true });
    expect(storedProject(settings)).toEqual({ isQuiet: true });
  },
);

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

it("changes a model setting and an option without replacing others on the same family and harness", () => {
  const shown = { modelSettings: { GPT: { context: 200_000, options: { pi: { pace: 1, crew: 4 } } } } };
  const wanted = { modelSettings: { GPT: { options: { pi: { pace: 2, cutoff: null } } } } };
  const mine = decodeChange(encodeChange(changeOf(shown, wanted)));

  const meanwhile: GlobalSettings = {
    modelSettings: {
      GPT: { effort: "low", context: 200_000, options: { pi: { pace: 1, crew: 4, extra: true }, other: { cost: 1 } } },
    },
  };

  expect(changedBy(meanwhile, mine)).toEqual({
    modelSettings: {
      GPT: { effort: "low", options: { pi: { pace: 2, cutoff: null, extra: true }, other: { cost: 1 } } },
    },
  });
  expect(changedBy(shown, changeOf(shown, {}))).toEqual({});
  expect(changedBy(meanwhile, changeOf(shown, {}))).toEqual({
    modelSettings: { GPT: { effort: "low", options: { pi: { extra: true }, other: { cost: 1 } } } },
  });
});

it("changes and resets whole picker choices even across concurrent edits", () => {
  const model = ModelId.make("demo/a");
  const shown = {
    model,
    effort: "high",
    speed: "fast",
    handover: "short",
    handoverOptions: { short: { count: 3 } },
    settleWhenDone: true,
    settleDoneAfterHours: 1,
  } as const;
  const concurrent = {
    model: ModelId.make("demo/b"),
    effort: "low",
    handover: "record",
    handoverOptions: { record: {} },
    settleWhenDone: false,
    isQuiet: true,
  } as const;
  const wanted = {
    ...shown,
    effort: "medium",
    handoverOptions: { short: { count: 4 } },
    settleDoneAfterHours: 0,
  } as const;
  const choices = decodeChange(encodeChange(changeOf(shown, wanted)));
  expect(changedBy(concurrent, choices)).toEqual({ ...wanted, isQuiet: true });
  expect(changedBy(shown, { model: null, handover: null, settleWhenDone: null })).toEqual({});
  expect(changedBy(shown, changeOf({ model, handover: "record", settleWhenDone: false }, {}))).toEqual({});
});
