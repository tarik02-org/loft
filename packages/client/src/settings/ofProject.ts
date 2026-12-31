import type { CredentialRef } from "@loft/domain/Credential";
import type { Environment } from "@loft/domain/Environment";
import { ENV, refOf, TEMPLATE } from "@loft/domain/Equipment";
import type { Template } from "@loft/domain/Template";
import { strictest } from "@loft/domain/Permission";
import type { Line, Thing } from "@loft/domain/Permission";
import { policiesAt } from "@loft/domain/Policy";
import type { Policy } from "@loft/domain/Policy";
import type { Project } from "@loft/domain/Project";
import { policyOfProject } from "@loft/domain/projectRules";
import type { Secret } from "@loft/domain/Secret";
import type { Source } from "@loft/domain/Settings";
import type { Thread } from "@loft/domain/Thread";
import type { Zone } from "@loft/domain/Zone";

import { keyOfThing } from "#/settings/lines.ts";

// What the page of a project has beside its own rules.

type Named = Pick<Project, "id" | "name">;

export interface RulesFrom {
  readonly source: Source;
  readonly lines: ReadonlyArray<Line>;
}

/** Of several that speak of the same in one place, the strictest counts. */
const together = (policies: ReadonlyArray<Policy>): ReadonlyArray<Line> =>
  [
    ...Map.groupBy(
      policies.flatMap(({ lines }) => lines),
      ({ thing }) => keyOfThing(thing),
    ).values(),
  ].flatMap((same) => strictest(same) ?? []);

/** What else holds in a project, the widest first. `parents` are those that it is inside of, from the top. */
export function rulesAround(
  policies: ReadonlyArray<Policy>,
  project: Named,
  zone: Pick<Zone, "id" | "name"> | undefined,
  parents: ReadonlyArray<Named>,
): ReadonlyArray<RulesFrom> {
  const own = policyOfProject(policies, project);
  const [everywhere = [], inZone = [], ...inProjects] = policiesAt(policies, {
    zoneId: zone?.id ?? null,
    projectIds: [...parents, project].map(({ id }) => id),
  });
  const here = (inProjects.at(-1) ?? []).filter((policy) => policy !== own);
  return [
    { source: { kind: "global", id: null, name: "Everywhere" } as const, lines: together(everywhere) },
    ...(zone === undefined
      ? []
      : [{ source: { kind: "zone", id: zone.id, name: zone.name } as const, lines: together(inZone) }]),
    ...parents.map(({ id, name }, index) => ({
      source: { kind: "project", id, name } as const,
      lines: together(inProjects[index] ?? []),
    })),
    // They hold in others too, so they are changed where all policies are.
    ...here.map(({ id, name, lines }) => ({ source: { kind: "policy", id, name } as const, lines })),
  ].filter(({ lines }) => lines.length > 0);
}

interface Used {
  /** The threads of the project and of all inside. */
  readonly threads: ReadonlyArray<Pick<Thread, "id" | "equipment">>;
  /** The environments that they work in. */
  readonly environmentIds: Project["environmentIds"];
  /** What its sandboxes are made from, unless an agent chooses. */
  readonly template: Template["id"] | undefined;
  readonly environments: ReadonlyArray<Pick<Environment, "id" | "name" | "target">>;
  readonly templates: ReadonlyArray<Pick<Template, "id" | "name">>;
  readonly secrets: ReadonlyArray<Pick<Secret, "ref" | "uses" | "isOfThread">>;
}

/** What agents of a project are likely to ask for: the logins, templates and environments that its threads had. */
export function likelyIn({
  threads,
  environmentIds,
  template,
  environments,
  templates,
  secrets,
}: Used): ReadonlyArray<Thing> {
  const ids = new Set<string>(threads.map(({ id }) => id));
  const brought = new Set<string>(threads.flatMap(({ equipment = [] }) => equipment.map(({ ref }) => ref)));
  const had = environments.filter(({ id, name }) => environmentIds.includes(id) || brought.has(refOf(ENV, name)));
  const madeFrom = new Set([
    template,
    ...had.map(({ target }) => (target._tag === "Made" ? target.templateId : undefined)),
  ]);
  const used = secrets.flatMap(({ ref, uses, isOfThread }): ReadonlyArray<CredentialRef> =>
    ref !== null && isOfThread !== true && uses?.some(({ threadId }) => threadId !== null && ids.has(threadId)) === true
      ? [ref]
      : [],
  );
  return [
    ...used.map((ref) => ({ _tag: "Credential", ref }) as const),
    ...templates
      .filter(({ id }) => madeFrom.has(id))
      .map(({ name }) => ({ _tag: "Own", what: "bring", target: refOf(TEMPLATE, name) }) as const),
    ...had
      // A sandbox is no more once its work is done: a rule is for what it is made from.
      .filter(({ target }) => target._tag !== "Made")
      .map(({ name }) => ({ _tag: "Equipment", ref: refOf(ENV, name) }) as const),
  ];
}
