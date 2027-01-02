import { expect, it } from "vite-plus/test";

import type { LevelId } from "./LevelId.ts";
import { ModelId } from "./Model.ts";
import { ProfileId } from "./Profile.ts";
import { layersOf, resolve } from "./Settings.ts";
import type { Settings } from "./Settings.ts";
import { changedBy } from "./SettingsChange.ts";
import { parseSettingsId, settingsId } from "./settingsLinks.ts";
import { ProjectId } from "./Project.ts";
import { KNOWN_SETTINGS, saidBefore, saysAlready } from "./settingValues.ts";
import type { WantedValue } from "./settingValues.ts";

const named = { model: String, profile: String, level: (id: LevelId) => id };
const model = ModelId.make("demo/echo");

/** What says something else by these than where nobody has said anything. */
const unusual = (settings: Settings) =>
  KNOWN_SETTINGS.filter(({ value }) => {
    const [now, usual] = [settings, {}].map((said) => value(resolve(layersOf(said, undefined, [])), named));
    return now?.words !== usual?.words;
  }).map(({ part }) => part);

it("lets agents propose these, and nothing that widens what they may do", () => {
  const wanted: Readonly<Record<string, WantedValue>> = {
    "general/part:newThreads": { model, effort: "low" },
    "general/part:subagents": { model },
    "general/part:settle": 14,
    "general/part:settleWhenDone": 2,
    "general/part:quiet": true,
    "general/part:coolAfterMinutes": 30,
    "notifications/part:asks": false,
    "notifications/part:failed": false,
    "notifications/part:done": false,
    "notifications/part:names": false,
    "agents/part:waitMinutes": 9,
    "agents/part:switchAfterWait": false,
    "agents/part:maxFailoversPerTurn": 7,
    "agents/part:delaySeconds": 7,
    "tasks/part:small": { model },
  };
  const proposable = KNOWN_SETTINGS.flatMap((one) =>
    one.proposable === undefined ? [] : [{ ...one, key: `${one.page}/${one.part.id}`, ...one.proposable }],
  );
  expect(proposable.map(({ key }) => key)).toEqual(Object.keys(wanted));

  for (const { key, part, change } of proposable) {
    expect(unusual(changedBy({}, change(wanted[key] ?? false) ?? {}))).toEqual([part]);
  }
});

it("leads back to what was said before, also in settings that have names", () => {
  const before: Settings = {
    model: { profile: ProfileId.make("00000000-0000-4000-8000-000000000001") },
    failover: { waitMinutes: 4, maxFailoversPerTurn: 2 },
    instructions: "Be brief.",
  };
  const change = { model, effort: "low", failover: { waitMinutes: 9, delaySeconds: 3 } } as const;
  const after = changedBy(before, change);
  expect(after).not.toEqual(before);
  expect([before, after].map((said) => saysAlready(said, change))).toEqual([false, true]);
  expect(changedBy(after, saidBefore(before, change))).toEqual(before);
});

it("names a row everywhere, and in a project", () => {
  const row = { page: "general", row: "part:settle" } as const;
  const projectId = ProjectId.make("00000000-0000-4000-8000-000000000002");
  for (const [target, id] of [
    [{ at: { _tag: "Everywhere" }, ...row }, "general/part:settle"],
    [{ at: { _tag: "Project", projectId }, ...row }, `project/${projectId}/general/part:settle`],
  ] as const) {
    expect(settingsId(target)).toBe(id);
    expect(parseSettingsId(id)).toEqual(target);
  }
  expect(["", "project/harbour"].map(parseSettingsId)).toEqual([undefined, undefined]);
});
