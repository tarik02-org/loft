import { ModelId } from "@loft/domain/Model";
import { expect, it } from "vite-plus/test";

import { InstanceRef } from "./Equipment.ts";
import { changedBy, factsOf, without } from "./ProjectMove.ts";
import { byId, DEEPEST, inFamily, insideOf, lineTo, meantOf, whyNotInside } from "./projectTree.ts";
import { PolicyId } from "./Policy.ts";
import { PresetId } from "./Preset.ts";
import type { Preset } from "./Preset.ts";
import { ProjectId } from "./Project.ts";
import { layerOfThread, layersOf, repositoriesIn, resolve } from "./Settings.ts";
import type { Settings } from "./Settings.ts";

const one = (id: string, parentId: string | null = null) => ({ id, parentId });
const tree = [one("a"), one("b", "a"), one("c", "b"), one("d", "a"), one("e")];

it("goes from the top to a project, and from a project to all inside", () => {
  expect(lineTo(byId(tree), "c").map(({ id }) => id)).toEqual(["a", "b", "c"]);
  expect(lineTo(byId(tree), null)).toEqual([]);
  expect(insideOf(tree, "a").map(({ id }) => id)).toEqual(["b", "d", "c"]);
  expect(insideOf(tree, "e")).toEqual([]);
});

const isGroup = ({ id }: { readonly id: string }) => id === "group";
it("means by a project no single thread that has one of its own, unless there is nothing else", () => {
  const named = { id: "harbour", isNamed: true };
  const [thread, group] = [
    { id: "thread", isNamed: false },
    { id: "group", isNamed: false },
  ];
  expect(meantOf([named, thread], isGroup)).toBe(named);
  expect(meantOf([named, group, thread], isGroup)).toBe(group);
  expect(meantOf([thread], isGroup)).toBe(thread);
  expect(meantOf([], isGroup)).toBeUndefined();
});

it("comes to an end where two lists that disagree make a circle", () => {
  const circle = [one("a", "b"), one("b", "a")];
  expect(lineTo(byId(circle), "a")).toHaveLength(2);
  expect(insideOf(circle, "a").map(({ id }) => id)).toEqual(["b"]);
});

it("puts none into itself or what is inside it, and no more than so many within each other", () => {
  expect(whyNotInside(tree, "a", "a")).toContain("inside itself");
  expect(whyNotInside(tree, "a", "c")).toContain("inside itself");
  expect(whyNotInside(tree, "c", "e")).toBeUndefined();
  const line = Array.from({ length: DEEPEST - 1 }, (_, index) =>
    one(`p${index}`, index === 0 ? null : `p${index - 1}`),
  );
  const last = `p${DEEPEST - 2}`;
  expect(whyNotInside([...line, ...tree], "c", last)).toBeUndefined();
  // It brings one that is inside it.
  expect(whyNotInside([...line, ...tree], "b", last)).toContain(String(DEEPEST));
});

const place = (name: string, settings: Settings) => ({ id: name, name, settings });
const GRAFANA = InstanceRef.make("mcp/grafana");
const all = {
  instructions: "general",
  model: ModelId.make("m/general"),
  equipment: { "mcp/grafana": "on" },
} as const;

it("adds instructions up from the widest, and says where each is from", () => {
  const settings = resolve(
    layersOf(all, place("zone", { instructions: "zone" }), [
      place("top", { instructions: "top" }),
      place("middle", {}),
      place("own", { instructions: "own", model: ModelId.make("m/own") }),
    ]),
  );
  expect(settings.instructions.map(({ source, value }) => [source.kind, source.id, value])).toEqual([
    ["global", null, "general"],
    ["zone", "zone", "zone"],
    ["project", "top", "top"],
    ["project", "own", "own"],
  ]);
  expect(settings.model).toEqual({ source: { kind: "project", id: "own", name: "own" }, value: "m/own" });
});

it("lets a child have On what is Off in its parent", () => {
  const parent = place("parent", { equipment: { "mcp/grafana": "off" } });
  const child = place("child", { equipment: { "mcp/grafana": "on" } });
  const both = resolve(layersOf(all, undefined, [parent, child]));
  const levelOf = (settings: typeof both) =>
    factsOf(settings, [{ ref: GRAFANA, usual: null }], []).find(({ setting }) => setting === "equipment");
  expect(levelOf(both)).toMatchObject({ value: "on", source: { id: "child" } });
  expect(levelOf(resolve(layersOf(all, undefined, [parent])))).toMatchObject({
    value: "off",
    source: { id: "parent" },
  });
});

it("names each repository once, however its address is written", () => {
  const settings = resolve(
    layersOf(all, undefined, [
      place("parent", { repositories: ["https://github.com/acme/app"] }),
      place("child", { repositories: ["git@github.com:Acme/App.git", "https://github.com/acme/site"] }),
    ]),
  );
  expect(repositoriesIn(settings).map(({ source, value }) => [source.id, value])).toEqual([
    ["parent", "https://github.com/acme/app"],
    ["child", "https://github.com/acme/site"],
  ]);
});

const facts = (name: string, settings: Settings) =>
  factsOf(resolve(layersOf(all, undefined, [place(name, settings)])), [], []);

it("warns before a move turns channel notifications back on", () => {
  const before = facts("one", { notificationChannels: [] });
  expect(changedBy(before, facts("two", {})).goes).toContainEqual(
    expect.objectContaining({ setting: "notificationChannels", value: [] }),
  );
});

it("tells apart what two places say, and not who says the same", () => {
  const before = facts("one", { instructions: "same", plugins: { memory: false } });
  const after = facts("two", { instructions: "same", plugins: { memory: true } });
  expect(without(after, before)).toEqual([
    { setting: "plugins", name: "memory", value: true, source: { kind: "project", id: "two", name: "two" } },
  ]);
});

it("reports losing an enforced permission level even when the project default stays the same", () => {
  const parent = { id: ProjectId.make("parent"), name: "Parent", settings: {} };
  const project = place("child", { level: "read" });
  const preset: Preset = {
    id: PresetId.make("safety"),
    name: "Safety",
    priority: 1,
    mode: "enforced",
    holds: [{ _tag: "Project", projectId: parent.id }],
    settings: { level: "read" },
  };
  const before = layersOf({}, undefined, [parent, project], [preset]);
  const after = layersOf({}, undefined, [project], [preset]);
  const thread = layerOfThread({ id: "thread", title: "Deploy", level: "full" }, 0);

  expect(resolve([...before, ...thread]).level?.value).toBe("read");
  expect(resolve([...after, ...thread]).level?.value).toBe("full");
  expect(changedBy(factsOf(resolve(before), [], []), factsOf(resolve(after), [], []))).toMatchObject({
    comes: [{ setting: "level", value: "read", source: { id: project.id } }],
    goes: [{ setting: "level", value: "read", source: { id: preset.id, enforced: true } }],
  });
});

it("tells which policies come and go with their lines", () => {
  const lines = [{ thing: { _tag: "Tools", category: "write" }, word: "ask" }] as const;
  const [careful, calm] = ["Careful", "Calm"].map((name) => ({ id: PolicyId.make(name), name, lines }));
  const at = (...policies: ReadonlyArray<typeof careful>) =>
    factsOf(
      resolve(layersOf(all, undefined, [])),
      [],
      policies.filter((policy) => policy !== undefined),
    );
  const { comes, goes } = changedBy(at(careful), at(calm));
  expect([comes, goes].map((found) => found.map(({ setting, name }) => [setting, name]))).toEqual([
    [["policies", "Calm"]],
    [["policies", "Careful"]],
  ]);
});

/** What each of them has from `all`. */
const EVERYWHERE = [
  ["instructions", "", "general"],
  ["model", "", "m/general"],
];

it("tells of the way to hand over as of all else that a project has from where it is", () => {
  const said = facts("one", {
    handover: "record",
    handoverOptions: { "handover/summary": { model: ModelId.make("demo/echo") } },
  });
  expect(said.map(({ setting, name, value }) => [setting, name, value])).toEqual([
    ...EVERYWHERE,
    ["handover", "", "record"],
    ["handoverOptions", "handover/summary", { model: ModelId.make("demo/echo") }],
  ]);
  // These are only about looks.
  expect(
    facts("one", { view: { look: "full" }, glance: { order: [], hidden: [] }, panels: { isQuiet: true } }),
  ).toHaveLength(EVERYWHERE.length);
});

it("shows a change to immediate failover before moving a project", () => {
  const before = facts("one", { failover: { delaySeconds: 30 } });
  const after = facts("two", { failover: { delaySeconds: 0 } });
  expect(without(after, before)).toEqual([
    { setting: "failover", name: "delaySeconds", value: 0, source: { kind: "project", id: "two", name: "two" } },
  ]);
});

it("uses only immediate relations, never a shared root or the previous parent", () => {
  const family = (here: ReturnType<typeof one>) => tree.filter((other) => inFamily(here, other)).map(({ id }) => id);
  expect(family(one("b", "a"))).toEqual(["a", "b", "c", "d"]);
  expect(family(one("a"))).toEqual(["a", "b", "d"]);
  expect(family(one("b", "e"))).toEqual(["b", "c", "e"]);
});
