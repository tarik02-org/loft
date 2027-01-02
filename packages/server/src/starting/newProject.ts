import type { EnvironmentId } from "@loft/domain/Environment";
import { ENV, refOf } from "@loft/domain/Equipment";
import { Rejected } from "@loft/domain/error";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Equipment } from "../equipment/Equipment.ts";
import { Projects } from "../projects/Projects.ts";

/** What whoever starts a project says of it, an agent as well as a program outside. */
export const NEW_PROJECT = {
  name: Schema.NonEmptyString.check(Schema.isMaxLength(80)).annotate({
    description: "In the person's list, in 2 to 6 words",
  }),
  task: Schema.NonEmptyString,
};

/** The environments that a new project gets from the one that it is started inside of. */
export const makeHandingOver = Effect.fn("makeHandingOver")(function* () {
  const equipment = yield* Equipment;
  const projects = yield* Projects;

  /** Of those that are attached there: what was made for that project alone stays in it. */
  const named = Effect.fnUntraced(function* (
    projectId: ProjectId,
    names: ReadonlyArray<string>,
    { threadId, seesSetup }: { readonly threadId?: ThreadId; readonly seesSetup: boolean },
  ) {
    const { environments } = yield* projects.equipped(projectId, threadId);
    const lasting = new Set(
      (yield* equipment.list).filter(({ isTemporary }) => !isTemporary).map(({ ref }) => String(ref)),
    );
    const able = environments.filter(({ name }) => lasting.has(refOf(ENV, name)));
    const missing = names.find((name) => !able.some((one) => one.name === name));
    if (missing === undefined) {
      return able.filter(({ name }) => names.includes(name)).map(({ id }) => id);
    }
    const others = !seesSetup
      ? ""
      : able.length === 0
        ? " There is none that could: an environment that Loft made for this project stays in it."
        : ` There are: ${able.map(({ name }) => name).join(", ")}`;
    return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: `"${missing}" cannot be handed over.${others}` });
  });

  return {
    named,
    /** Those with the ones that are On there. */
    withUsual: (projectId: ProjectId, ids: ReadonlyArray<EnvironmentId>) =>
      Effect.map(equipment.atFirst(projectId), (usual): ReadonlyArray<EnvironmentId> => [...usual, ...ids]),
  };
});
