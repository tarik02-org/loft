import { availableIn } from "@loft/domain/EntityScope";
import type { MovePreview } from "@loft/domain/ProjectMove";
import { changedBy, factsOf } from "@loft/domain/ProjectMove";
import { policiesAt } from "@loft/domain/Policy";
import type * as Project from "@loft/domain/Project";
import { insideOf } from "@loft/domain/projectTree";
import * as Settings from "@loft/domain/Settings";
import { isIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { Credentials } from "../credentials/Credentials.ts";
import { Equipment } from "../equipment/Equipment.ts";
import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { Projects } from "../projects/Projects.ts";

/** What a project would have elsewhere, beside what it has now. Whether it can be there is found by trying. */
export const previewMove = Effect.fn("previewMove")(function* (
  id: Project.ProjectId,
  parentId: Project.ProjectId | null,
) {
  const catalog = yield* Catalog;
  const projects = yield* Projects;
  const { own, parents, settings } = yield* projects.equipped(id);
  const target = parentId === null ? undefined : yield* projects.equipped(parentId);
  const next = target === undefined ? [] : [...target.parents, target.own];
  const [zones, instances] = [yield* catalog.zones, yield* (yield* Equipment).list];
  const to = target?.own.zoneId ?? own.zoneId;
  const { settings: global, presets } = yield* catalog.defaults;
  const after = Settings.resolve(
    Settings.layersOf(
      global,
      zones.find((zone) => zone.id === to),
      [...next, own],
      presets,
    ),
  );
  const policies = yield* catalog.policies;
  const facts = (zoneId: typeof to, resolved: Settings.Resolved) =>
    factsOf(
      resolved,
      instances.filter((instance) => availableIn(instance, zoneId, resolved.projectIds)),
      policiesAt(policies, { zoneId, projectIds: resolved.projectIds }).flat(),
    );
  const [had, has] = [facts(own.zoneId, settings), facts(to, after)];
  const inside = insideOf(yield* projects.list, id).map((project) => project.id);
  const all = yield* (yield* PluginRegistry).belongings.of([
    ...[...parents, ...next].map((project) => project.id),
    id,
    ...inside,
  ]);
  const kept = all.filter(({ zoneId }) => zoneId !== null);
  /** For those of the first that are not among the others, or are in another zone there. */
  const keptFor = (from: ReadonlyArray<Project.Project>, others: ReadonlyArray<Project.Project>, zoneId: typeof to) =>
    from
      .filter((project) => !others.some((other) => other.id === project.id) || own.zoneId !== to)
      .flatMap((project) => kept.filter((one) => one.projectId === project.id && one.zoneId === zoneId));
  const credentials = (yield* (yield* Credentials).list).filter(({ threadId }) => threadId === null);
  const hadIn = (zoneId: typeof to, line: ReadonlyArray<Project.Project>) =>
    credentials
      .filter((one) =>
        one.projectId === undefined ? isIn(one.zones, zoneId) : line.some((project) => project.id === one.projectId),
      )
      .map(({ ref, projectId = null }) => ({ ref, projectId }));
  const [credentialsNow, credentialsThen] = [hadIn(own.zoneId, parents), hadIn(to, next)];
  const besides = (some: typeof credentialsNow, others: typeof credentialsNow) =>
    some.filter(({ ref }) => !others.some((other) => other.ref === ref));
  const preview: MovePreview = {
    problem: yield* projects.tryMove(id, parentId),
    zone: { from: own.zoneId, to },
    ...changedBy(had, has),
    credentials: {
      comes: besides(credentialsThen, credentialsNow),
      goes: besides(credentialsNow, credentialsThen),
    },
    kept: {
      comes: keptFor(next, parents, to),
      goes: keptFor(parents, next, own.zoneId),
      stays:
        own.zoneId === to
          ? []
          : kept.filter(
              ({ projectId, zoneId }) => (projectId === id || inside.includes(projectId)) && zoneId === own.zoneId,
            ),
    },
  };
  return preview;
});
