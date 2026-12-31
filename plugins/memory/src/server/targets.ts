import type { ProjectId } from "@loft/domain/Project";
import { repositoryOf } from "@loft/domain/Repository";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Memory, MemoryScope } from "../Memory.ts";
import type { Reach } from "./Memories.ts";
import { reaches } from "./reach.ts";

// Where a memory is, as agents say it.

export const ScopeName = Schema.Literals(["repository", "project", "parent", "environment", "zone", "global"]);

export const Where = {
  scope: Schema.optionalKey(
    ScopeName.annotate({
      description:
        "Where it applies, as narrow as the fact. `project` is this one with all inside it, `parent` the one around it, `zone` all that this conversation could reach, and `global` everywhere: then the person is asked. Without it, the repository you work in, else the parent, or this project",
    }),
  ),
  of: Schema.optionalKey(
    Schema.String.annotate({
      description: "Which one, if there are several: `github.com/acme/app`, `nimbus`",
    }),
  ),
};
/** The place an agent means, among those that apply. */
const scopeFrom = Effect.fnUntraced(function* (
  { scope, of }: { readonly scope?: typeof ScopeName.Type; readonly of?: string },
  { own, parents, zone }: Reach,
): Effect.fn.Return<MemoryScope, Tool.ToolFailure> {
  const { id: zoneId, repositories, allRepositories, environments } = zone;
  const inProject = (id: ProjectId): MemoryScope => ({ _tag: "Project", zoneId, projectId: id });
  const [nearest] = parents;
  const usual = repositories.length > 0 ? "repository" : nearest === undefined ? "project" : "parent";
  const kind = scope ?? usual;
  if (kind === "global") {
    return { _tag: "Global" };
  }
  if (kind === "project") {
    return inProject(own.id);
  }
  if (kind === "parent") {
    const parent = of === undefined ? nearest : parents.find(({ name }) => name === of);
    return parent === undefined
      ? yield* Tool.failed(
          nearest === undefined
            ? "This project is inside no other one. Say `project` for itself."
            : `Say in \`of\` which one: ${parents.map(({ name }) => name).join(", ")}`,
        )
      : inProject(parent.id);
  }
  switch (kind) {
    case "zone":
      return { _tag: "Zone", zoneId };
    case "repository": {
      const named = of === undefined ? undefined : (repositoryOf(of) ?? of.toLowerCase());
      const known = named === undefined && repositories.length > 0 ? repositories : allRepositories;
      const fitting = known.filter((one) => named === undefined || one === named || one.endsWith(`/${named}`));
      const [repository] = fitting;
      return repository !== undefined && fitting.length === 1
        ? { _tag: "Repository", zoneId, repository }
        : yield* Tool.failed(
            known.length === 0
              ? "No repository with a remote is known here. One is found once you work in a checkout of it in an environment."
              : `Say in \`of\` which repository: ${known.join(", ")}`,
          );
    }
    case "environment": {
      const fitting = environments.filter(({ name }) => of === undefined || name === of);
      const [environment] = fitting;
      return environment !== undefined && fitting.length === 1
        ? { _tag: "Environment", zoneId, environmentId: environment.id }
        : yield* Tool.failed(
            environments.length === 0
              ? "No environment is attached here."
              : `Say in \`of\` which environment: ${environments.map(({ name }) => name).join(", ")}`,
          );
    }
  }
});

/** The same, if whoever has a hand in it reaches that too. */
export const placeFrom = Effect.fnUntraced(function* (where: Parameters<typeof scopeFrom>[0], reach: Reach) {
  const scope = yield* scopeFrom(where, reach);
  return reaches(reach, scope)
    ? scope
    : yield* Tool.failed("Whoever wrote here from outside does not reach what is kept there.");
});

/** Whether a memory is at a place, as agents call it. */
export const isAt = ({ scope }: Pick<Memory, "scope">, name: typeof ScopeName.Type, { own }: Reach): boolean =>
  scope._tag === "Project"
    ? name === (scope.projectId === own.id ? "project" : "parent")
    : scope._tag.toLowerCase() === name;
