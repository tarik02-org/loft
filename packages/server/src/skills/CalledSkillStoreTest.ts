import type { ProjectId } from "@loft/domain/Project";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { CalledSkillStore } from "./CalledSkillStore.ts";
import type { ReadSkill, StoredCalledSkill } from "./CalledSkillStore.ts";

interface Row {
  readonly skill: StoredCalledSkill;
  readonly files: ReadSkill["version"]["files"];
}

const inOrder = <A>(all: ReadonlyArray<A>, keyOf: (one: A) => string) =>
  all.toSorted((one, other) => (keyOf(one) < keyOf(other) ? -1 : 1));

/** `CalledSkillStore` in memory. It asks for neither the project nor the server of what it is given. */
export const CalledSkillStoreTest = Layer.sync(CalledSkillStore, () => {
  let rows: ReadonlyArray<Row> = [];

  const skills = (isIt: (id: ProjectId) => boolean) =>
    Effect.sync(() =>
      inOrder(
        rows.map(({ skill }) => skill).filter(({ projectId }) => isIt(projectId)),
        ({ server, name }) => `${server}/${name}`,
      ),
    );
  const files = (isIt: (id: ProjectId) => boolean) =>
    Effect.sync(() =>
      inOrder(
        rows.flatMap(({ skill: { projectId, server, name }, files: all }) =>
          isIt(projectId)
            ? all.map(({ path, size, isExecutable, digest }) => ({
                projectId,
                server,
                name,
                path,
                size,
                isExecutable,
                digest,
              }))
            : [],
        ),
        ({ server, name, path }) => `${server}/${name}/${path}`,
      ),
    );

  return CalledSkillStore.of({
    all: Effect.all({ skills: skills(() => true), files: files(() => true) }),
    ofProject: (id) => skills((one) => one === id),
    files: (id) => files((one) => one === id),
    content: ({ projectId, server, name, path }) =>
      Effect.sync(
        () =>
          rows
            .find(({ skill }) => skill.projectId === projectId && skill.server === server && skill.name === name)
            ?.files.find((file) => file.path === path)?.bytes,
      ),
    put: (projectId, { server, name, version }) =>
      Effect.map(Clock.currentTimeMillis, (calledAt) => {
        const { digest, commit, description, notes } = version;
        const skill = { projectId, server, name, version: { digest, commit, description, notes }, calledAt };
        rows = rows
          .filter((row) => row.skill.projectId !== projectId || row.skill.server !== server || row.skill.name !== name)
          .concat({ skill, files: version.files });
      }),
  });
});
