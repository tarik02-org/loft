import * as FreeName from "@loft/utils/FreeName";

import type { Line } from "./Permission.ts";
import { LONGEST_NAME, nameForProject } from "./Policy.ts";
import type { Policy, SavePolicy } from "./Policy.ts";
import type { Project } from "./Project.ts";

// The rules of a project, as its page has them: the lines of a policy that holds in this project alone.

type Named = Pick<Project, "id" | "name">;

/** The one that its page shows and changes. */
export function policyOfProject(policies: ReadonlyArray<Policy>, { id, name }: Named): Policy | undefined {
  const own = policies.filter(({ holds }) => {
    const [first, ...others] = holds;
    return first?._tag === "Project" && first.projectId === id && others.length === 0;
  });
  return own.find((policy) => policy.name === nameForProject(name)) ?? own[0];
}

/** What fits behind a name that another one has. */
const NUMBER = " 999".length;

const nameFor = (policies: ReadonlyArray<Policy>, { name }: Named): string => {
  const taken = new Set(policies.map((policy) => policy.name));
  const own = nameForProject(name);
  return taken.has(own) ? FreeName.among(taken, own.slice(0, LONGEST_NAME - NUMBER).trim(), " ") : own;
};

export interface PolicySaved {
  /** A new one without it. */
  readonly policy: Policy | undefined;
  /** Nothing if it goes, as it says nothing any more. */
  readonly wanted: SavePolicy | undefined;
}

/** What is to be saved for a project to have these rules. Its policy is made with the first, and goes with the last. */
export function savingRules(policies: ReadonlyArray<Policy>, project: Named, lines: ReadonlyArray<Line>): PolicySaved {
  const policy = policyOfProject(policies, project);
  return {
    policy,
    wanted:
      lines.length === 0
        ? undefined
        : {
            name: policy?.name ?? nameFor(policies, project),
            lines,
            holds: [{ _tag: "Project", projectId: project.id }],
          },
  };
}
