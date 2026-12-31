import { ProjectId } from "@loft/domain/Project";
import { ProjectRpcs } from "@loft/domain/ProjectRpcs";
import * as Effect from "effect/Effect";

import type { AgentRunner } from "../agent/AgentRunner.ts";
import type { Catalog } from "../catalog/Catalog.ts";
import type { EngineSessions } from "../engines/EngineSessions.ts";
import type { Equipment } from "../equipment/Equipment.ts";
import type { Subscriptions } from "../events/Subscriptions.ts";
import type { Attachments } from "../files/Attachments.ts";
import type { History } from "../history/History.ts";
import type { Machines } from "../machines/Machines.ts";
import type { Terminals } from "../terminals/Terminals.ts";
import type { Threads } from "../threads/Threads.ts";
import { equipByHand } from "../actions/equipByHand.ts";
import { previewMove } from "../actions/previewMove.ts";
import { deleteProject, removeForGood } from "../actions/deleteProject.ts";
import { once } from "@loft/database/once";
import { updateProject } from "../actions/updateProject.ts";
import type { Requests } from "../access/Requests.ts";
import { Belongings } from "./Belongings.ts";
import { ProjectOutcomes } from "./ProjectOutcomes.ts";
import { Projects } from "./Projects.ts";

export const projectRpcs = ProjectRpcs.toLayer(
  Effect.gen(function* () {
    const store = yield* Projects;
    const belongings = yield* Belongings;
    const outcomes = yield* ProjectOutcomes;
    const services = yield* Effect.context<
      | AgentRunner
      | Attachments
      | Belongings
      | Catalog
      | EngineSessions
      | Equipment
      | History
      | Machines
      | Requests
      | Subscriptions
      | Terminals
      | Threads
      | Projects
    >();
    return ProjectRpcs.of({
      "projects.list": () => store.list,
      "projects.some": ({ projectIds }) => store.some(projectIds),
      "projects.outcomes": () => outcomes.all,
      "projects.create": ({ newId, ...project }) =>
        once(newId, (id) => Effect.map(store.some([ProjectId.make(id)]), ([made]) => made), store.make(project, newId)),
      "projects.update": ({ projectId, ...change }) =>
        Effect.provideContext(updateProject(projectId, change), services),
      "projects.configure": ({ projectId, settings }) => store.configure(projectId, settings),
      "projects.move": ({ projectId, parentId, name, newId }) => store.move(projectId, parentId, name, newId),
      "projects.previewMove": ({ projectId, parentId }) =>
        Effect.provideContext(previewMove(projectId, parentId), services),
      "projects.kept": ({ projectIds }) => belongings.of(projectIds),
      "projects.enter": ({ projectId, zoneId }) => store.enter(projectId, zoneId),
      "projects.pin": ({ projectIds }) => store.pin(projectIds),
      "projects.remove": ({ projectId, children }) =>
        Effect.provideContext(deleteProject(projectId, children), services),
      "projects.deleted": () => store.deleted,
      "projects.deletedWith": ({ id }) => Effect.map(store.deletedWith(id), (found) => found ?? null),
      "projects.restore": ({ projectId }) => store.restore(projectId),
      "projects.removeForGood": ({ projectId }) => Effect.provideContext(removeForGood(projectId), services),
      "projects.equip": ({ projectId, ...change }) => Effect.provideContext(equipByHand(projectId, change), services),
      "projects.layout": ({ projectId }) => store.layout(projectId),
      "projects.saveLayout": ({ projectId, layout }) => store.saveLayout(projectId, layout),
    });
  }),
);
