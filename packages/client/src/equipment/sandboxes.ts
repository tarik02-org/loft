import type { Environment } from "@loft/domain/Environment";
import type { Machine, ShownProvider } from "@loft/domain/Machine";
import type { Project } from "@loft/domain/Project";
import type { Template } from "@loft/domain/Template";
import { templateUpdate } from "@loft/domain/templateUpdate";
import { among } from "@loft/plugin/client/facets";
import type { Facet, FacetValue } from "@loft/plugin/client/facets";

import { machineState } from "#/equipment/machines.ts";

// The list of all sandboxes: what is known of each, in which order they stand, and what they are found by.

/** In the order of the list: first what a person may have to do something about. */
export const SANDBOX_GROUPS = [
  { id: "trouble", name: "In trouble" },
  { id: "awake", name: "Awake" },
  { id: "away", name: "Unavailable" },
  { id: "asleep", name: "Asleep" },
  { id: "archived", name: "Archived" },
] as const;
export type SandboxGroup = (typeof SANDBOX_GROUPS)[number]["id"];

const AT_REST = { requested: "awake", hot: "awake", cold: "asleep", archived: "archived" } as const;

/** Where it stands in the list. One on its way is where it goes to, so that it moves once. */
export function groupOf(machine: Machine | undefined): SandboxGroup {
  // One that was just made is known a moment later.
  if (machine === undefined) {
    return "awake";
  }
  const { tone } = machineState(machine);
  if (tone === "trouble" || tone === "away") {
    return tone;
  }
  const { state, wanted } = machine;
  const at = wanted === "deleted" ? state : wanted;
  return at === "lost" || at === "deleted" ? "trouble" : AT_REST[at];
}

export const isSandbox = ({ target }: Pick<Environment, "target">): boolean => target._tag === "Made";

export interface Sandbox {
  readonly environment: Environment;
  readonly machine: Machine | undefined;
  readonly group: SandboxGroup;
  /** What a person knows it by: its project, or its own name without one. */
  readonly title: string;
  readonly project: FacetValue | undefined;
  readonly template: FacetValue | undefined;
  /** What runs it. */
  readonly server: FacetValue | undefined;
  /** Whether its template says something else by now. */
  readonly hasChanged: boolean;
}

interface Named {
  readonly projects: ReadonlyArray<Pick<Project, "id" | "name">>;
  readonly templates: ReadonlyArray<Template>;
  readonly providers: ReadonlyArray<Pick<ShownProvider, "id" | "name">>;
}
interface Lists extends Named {
  readonly environments: ReadonlyArray<Environment>;
  readonly machines: ReadonlyArray<Machine>;
}

const PLACES = new Map(SANDBOX_GROUPS.map(({ id }, index) => [id, index]));
const placeOf = ({ group }: Sandbox) => PLACES.get(group) ?? 0;

/** All that Loft made from templates, in the order of the list. */
export function sandboxesOf({ environments, machines, projects, templates, providers }: Lists): ReadonlyArray<Sandbox> {
  const machineOf = new Map(machines.map((machine) => [machine.environmentId, machine]));
  const projectOf = new Map(projects.map((project) => [project.id, project]));
  const templateOf = new Map(templates.map((template) => [template.id, template]));
  const serverOf = new Map(providers.map((provider) => [provider.id, provider]));
  return environments
    .flatMap((environment): ReadonlyArray<Sandbox> => {
      const { id, name, target } = environment;
      if (target._tag !== "Made") {
        return [];
      }
      const machine = machineOf.get(id);
      const template = templateOf.get(target.templateId);
      const projectId = machine?.projectId ?? null;
      const project = projectId === null ? undefined : projectOf.get(projectId);
      return [
        {
          environment,
          machine,
          group: groupOf(machine),
          title: project?.name ?? name,
          project,
          template,
          server: machine && serverOf.get(machine.spec.provider),
          hasChanged:
            machine !== undefined && template !== undefined && templateUpdate(machine, template) !== undefined,
        },
      ];
    })
    .toSorted(
      (one, other) =>
        placeOf(one) - placeOf(other) ||
        one.title.localeCompare(other.title) ||
        one.environment.name.localeCompare(other.environment.name),
    );
}

/** In which order each group of the list is. */
export const SANDBOX_ORDERS = [
  ["name", "By project"],
  ["size", "Largest first"],
] as const;
export type SandboxOrder = (typeof SANDBOX_ORDERS)[number][0];
export const inOrder = (all: ReadonlyArray<Sandbox>, order: SandboxOrder): ReadonlyArray<Sandbox> =>
  order === "name"
    ? all
    : all.toSorted(
        (one, other) => placeOf(one) - placeOf(other) || (other.machine?.takes ?? 0) - (one.machine?.takes ?? 0),
      );

const UPDATES = [
  { id: "changed", name: "Template has changed" },
  { id: "same", name: "Up to date" },
];
const NO_PROJECT = { id: "none", name: "No project" };
const nameIn = (all: ReadonlyArray<FacetValue>) => {
  const names = new Map(all.map(({ id, name }) => [id, name]));
  return (id: string) => names.get(id);
};
const ifKnown = (value: FacetValue | undefined) => (value === undefined ? [] : [value]);

/** The one that has a list of its own, as people look for a sandbox by its project most. */
export const BY_PROJECT = "project";
export const sandboxFacets = ({ projects, templates, providers }: Named): ReadonlyArray<Facet<Sandbox>> => [
  {
    id: BY_PROJECT,
    name: "Project",
    of: ({ project }) => [project ?? NO_PROJECT],
    called: nameIn([...projects, NO_PROJECT]),
  },
  { id: "state", name: "State", all: SANDBOX_GROUPS, of: ({ group }) => among(SANDBOX_GROUPS)(group) },
  {
    id: "update",
    name: "Update",
    all: UPDATES,
    of: ({ template, hasChanged }) => (template === undefined ? [] : among(UPDATES)(hasChanged ? "changed" : "same")),
  },
  { id: "template", name: "Template", of: ({ template }) => ifKnown(template), called: nameIn(templates) },
  { id: "server", name: "Server", of: ({ server }) => ifKnown(server), called: nameIn(providers) },
];

/** What words are looked for in. */
export const wordsOf = ({ project, template, environment: { name } }: Sandbox): string =>
  [project?.name, name, template?.name].filter((part) => part !== undefined).join(" ");
