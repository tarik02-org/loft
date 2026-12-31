import { EnvironmentId, EnvironmentName } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { ProviderId, TemplateId, TemplateName } from "@loft/domain/Template";
import { ALL_ZONES } from "@loft/domain/Zones";
import { fits, groupsOf, stillThere } from "@loft/plugin/client/facets";
import { expect, it } from "vite-plus/test";

import { groupOf, sandboxesOf, sandboxFacets, wordsOf } from "#/equipment/sandboxes.ts";
import { box } from "../testing/machineKit.ts";

it("puts a sandbox where it is going, unless it is in trouble or nobody can reach it", () => {
  const groups = (
    [
      { state: "requested" },
      { state: "cold" },
      { wanted: "cold" },
      { state: "archived", wanted: "archived" },
      { state: "archived" },
      { state: "cold", wanted: "deleted" },
      { state: "archived", wanted: "deleted" },
      { state: "lost", wanted: "cold" },
      { state: "requested", problem: "No such image" },
      { isAway: true, problem: "No answer" },
    ] as const
  ).map((change) => groupOf(box(change)));
  expect(groups).toEqual([
    "awake",
    "awake",
    "asleep",
    "archived",
    "awake",
    "asleep",
    "archived",
    "trouble",
    "trouble",
    "away",
  ]);
});

const made = (id: string, projectId: string | null, change: Parameters<typeof box>[0] = {}, templateId = "node") => ({
  environment: {
    id: EnvironmentId.make(id),
    name: EnvironmentName.make(`node-${id}`),
    target: { _tag: "Made", templateId: TemplateId.make(templateId) },
    zones: ALL_ZONES,
  } as const,
  machine: box({
    environmentId: EnvironmentId.make(id),
    projectId: projectId === null ? null : ProjectId.make(projectId),
    ...change,
  }),
});
const CELLAR = ProviderId.make("cellar");
const asleep = { state: "cold", wanted: "cold" } as const;
const ALL = [
  made("1a", "tides", asleep),
  made("2b", "charts", asleep),
  made("3c", null, asleep),
  made("4d", "tides"),
  made("5e", "gone", { state: "lost" }),
  made("6f", "charts", { ...asleep, spec: { ...box().spec, image: "debian:13" } }),
  made("7a", "other tides", { ...asleep, spec: { ...box().spec, provider: CELLAR } }, "reef"),
];
const template = (id: string, name: string, provider = box().spec.provider) => ({
  ...box().spec,
  provider,
  id: TemplateId.make(id),
  name: TemplateName.make(name),
  zones: ALL_ZONES,
});
const NAMES = {
  projects: [
    { id: ProjectId.make("tides"), name: "Tides" },
    { id: ProjectId.make("charts"), name: "Charts" },
    // Two may be called the same.
    { id: ProjectId.make("other tides"), name: "Tides" },
    { id: ProjectId.make("empty"), name: "Empty" },
  ],
  templates: [template("node", "node"), template("reef", "coral", CELLAR)],
  providers: [
    { id: box().spec.provider, name: "microsandbox on attic" },
    { id: CELLAR, name: "microsandbox on cellar" },
  ],
};
const listed = sandboxesOf({
  environments: ALL.map(({ environment }) => environment),
  machines: ALL.map(({ machine }) => machine),
  ...NAMES,
});
const FACETS = sandboxFacets(NAMES);
const those = (...chosen: ReadonlyArray<string>) =>
  listed.filter((one) => fits(FACETS, one, chosen)).map(({ environment }) => environment.id);

it("has those in trouble and awake first, and in each group those of one project together", () => {
  expect(listed.map(({ title, environment }) => `${title} ${environment.id}`)).toEqual([
    // Its project is there no more.
    "node-5e 5e",
    "Tides 4d",
    "Charts 2b",
    "Charts 6f",
    "node-3c 3c",
    "Tides 1a",
    "Tides 7a",
  ]);
});

it("narrows them down by state, project, template, server, and whether the template has changed", () => {
  expect(those("state awake", "state trouble")).toEqual(["5e", "4d"]);
  expect(those("project tides", "state asleep")).toEqual(["1a"]);
  expect(those("project other tides")).toEqual(["7a"]);
  expect(those("project none")).toEqual(["5e", "3c"]);
  expect(those("template reef")).toEqual(["7a"]);
  expect(those("template node")).toHaveLength(6);
  expect(those("server cellar")).toEqual(["7a"]);
  expect(those(`server ${box().spec.provider}`)).toHaveLength(6);
  expect(those("update changed")).toEqual(["6f"]);
  expect(those("update same", "project charts")).toEqual(["2b"]);
});

it("calls a chosen one by its name of now, also without a sandbox, and lets go of one that is gone", () => {
  const chosen = ["project empty", "project gone", "project none", "state awake", "server gone"];
  const known = stillThere(FACETS, chosen);
  expect(known).toEqual(["project empty", "project none", "state awake"]);
  const [projects] = groupsOf(FACETS, [], known);
  expect(projects?.options).toEqual([
    ["project empty", "Empty"],
    ["project none", "No project"],
  ]);
});

it("is found by its project, its name and its template", () => {
  const last = listed.at(-1);
  expect(last && wordsOf(last)).toBe("Tides node-7a coral");
});
