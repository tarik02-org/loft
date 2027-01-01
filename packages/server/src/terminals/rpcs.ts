import type { ProjectFolder } from "@loft/domain/ProjectFolder";
import type { Environment } from "@loft/domain/Environment";
import { NotFound } from "@loft/domain/error";
import { TerminalRpcs } from "@loft/domain/TerminalRpcs";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { Threads } from "../threads/Threads.ts";
import { Folders } from "../folders/Folders.ts";
import { Projects } from "../projects/Projects.ts";
import { once } from "@loft/database/once";
import { Terminals } from "./Terminals.ts";

export const terminalRpcs = TerminalRpcs.toLayer(
  Effect.gen(function* () {
    const store = yield* Terminals;
    const threads = yield* Threads;
    const projects = yield* Projects;
    const folders = yield* Folders;
    const { environment } = yield* Catalog;
    return TerminalRpcs.of({
      "terminals.commands": ({ threadId }) => Effect.flatMap(threads.meta(threadId), store.commands),
      "terminals.shells": ({ projectId }) => Effect.andThen(projects.get(projectId), store.shells(projectId)),
      "terminals.running": ({ environmentId }) => store.runningIn(environmentId),
      "terminals.atWork": ({ terminalId }) => store.isAtWork(terminalId),
      "terminals.open": Effect.fnUntraced(function* ({ projectId, environmentId, folderId, shell, newId }) {
        yield* projects.get(projectId);
        const shells = store.shells(projectId);
        const open = (at: Environment, folder?: ProjectFolder) =>
          once(
            newId,
            (id) => Effect.map(shells, (all) => all.find((one) => one.id === id)),
            store.open(projectId, at, { folder, shell, newId }),
          );
        const at = yield* environment(environmentId);
        if (folderId === undefined) {
          return yield* open(at);
        }
        const folder = (yield* folders.list(projectId)).find((one) => one.id === folderId);
        return folder?.environmentId === environmentId
          ? yield* open(at, folder)
          : yield* new NotFound({ entity: "Folder", id: folderId });
      }),
      "terminals.openAlone": ({ environmentId }) => Effect.flatMap(environment(environmentId), store.openAlone),
      "terminals.closeAlone": ({ environmentId }) => store.closeAlone(environmentId),
      "terminals.close": ({ terminalId }) => store.close(terminalId),
    });
  }),
);
