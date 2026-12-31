import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { expect, it } from "@effect/vitest";

import { Catalog } from "../catalog/Catalog.ts";
import { EnvironmentConnections } from "../environments/EnvironmentConnections.ts";
import { EnvironmentFiles } from "../environments/EnvironmentFiles.ts";
import { FolderStore } from "./FolderStore.ts";
import type { StoredFolder } from "./FolderStore.ts";
import { FolderId } from "@loft/domain/ProjectFolder";
import { NO_ZONE } from "@loft/domain/Zones";
import { makeWanted, whyNotForAgents } from "./wantedFolder.ts";

const HOME = "/home/mira";
const PROJECT = ProjectId.make("project");
const NIMBUS = EnvironmentId.make("nimbus");

it("leaves to agents only folders that somebody's task can be in, and none that a person took away", () => {
  const free = { home: HOME, isTakenAway: false };
  expect(whyNotForAgents(`${HOME}/work/tides`, free)).toBeUndefined();
  expect(whyNotForAgents(`${HOME}/work/tides`, { ...free, isTakenAway: true })).toContain("took");
  for (const path of [HOME, `${HOME}/.cache/x`, "/etc/nginx", `${HOME}/work/tides/.git`]) {
    expect(whyNotForAgents(path, free)).toContain("no folder for the work");
  }
});

const takenAway: StoredFolder = {
  id: FolderId.make("folder"),
  projectId: PROJECT,
  environmentId: NIMBUS,
  path: `${HOME}/work/old`,
  isRepository: false,
  remote: null,
  isMain: false,
  isHidden: true,
  isByAgent: true,
};
/** An environment with these folders, and a checkout at the first of them. */
const nimbus = (...there: ReadonlyArray<string>) =>
  Layer.mergeAll(
    Layer.mock(Catalog, {
      environment: (id) =>
        Effect.succeed({ id, name: "nimbus", target: { _tag: "Ssh", host: "nimbus" }, zones: NO_ZONE }),
    }),
    Layer.mock(EnvironmentConnections, {
      status: () => Effect.succeed({ home: HOME, os: "linux", shell: "bash" } as never),
    }),
    Layer.mock(EnvironmentFiles, {
      entry: (_environment, path) =>
        Effect.succeed(there.includes(path) ? ({ name: path, kind: "directory" } as never) : undefined),
    }),
    Layer.mock(FolderStore, { ofProjectAt: () => Effect.succeed([takenAway]) }),
  );
const wanted = (path: string, ...there: ReadonlyArray<string>) =>
  makeWanted({
    look: ({ environmentId, path: asked }) =>
      Effect.succeed({ environmentId, path: asked.replace(/\/src$/, ""), isRepository: true, remote: null }),
  }).pipe(
    Effect.flatMap((look) => look(PROJECT, { environmentId: NIMBUS, path })),
    Effect.provide(nimbus(...there)),
  );

it.effect("says what a folder comes to before the project has the environment", () =>
  Effect.gen(function* () {
    const checkout = yield* wanted("~/work/tides/src", `${HOME}/work/tides/src`);
    const missing = yield* wanted("~/work/new");
    const removed = yield* Effect.flip(wanted("~/work/old", `${HOME}/work/old`));
    const ofTools = yield* Effect.flip(wanted("~/.cache/new"));
    // Of a checkout it is the top.
    expect(checkout).toEqual({ path: `${HOME}/work/tides`, home: HOME, isThere: true });
    expect(missing).toEqual({ path: `${HOME}/work/new`, home: HOME, isThere: false });
    expect(removed.message).toContain("took");
    expect(ofTools.message).toContain("no folder for the work");
  }),
);
