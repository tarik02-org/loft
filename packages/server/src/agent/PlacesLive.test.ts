import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import type { Environment } from "@loft/domain/Environment";
import { EnvironmentId, EnvironmentUnavailable } from "@loft/domain/Environment";
import { threadOf } from "@loft/domain/testing/threads";
import { NO_ZONE } from "@loft/domain/Zones";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ComputerLinks } from "../environments/ComputerLinks.ts";
import { EnvironmentFiles } from "../environments/EnvironmentFiles.ts";
import { EnvironmentPrograms } from "../environments/EnvironmentPrograms.ts";
import { EnvironmentShells } from "../environments/EnvironmentShells.ts";
import { WorkspaceFiles } from "../files/WorkspaceFiles.ts";
import { Folders } from "../folders/Folders.ts";
import type { Begin } from "../folders/Folders.ts";
import { Machines } from "../machines/Machines.ts";
import { Projects } from "../projects/Projects.ts";
import type { Equipped } from "../projects/Projects.ts";
import { Shell } from "../shell/Shell.ts";
import { Terminals } from "../terminals/Terminals.ts";
import { Threads } from "../threads/Threads.ts";
import { Places } from "./Places.ts";
import { PlacesLive } from "./PlacesLive.ts";

const NIMBUS: Environment = {
  id: EnvironmentId.make("nimbus-id"),
  name: "nimbus",
  target: { _tag: "Ssh", host: "nimbus" },
  zones: NO_ZONE,
};
const THREAD = threadOf("thread");
const REPOSITORY = "/home/mira/tides";

interface World {
  /** Where commands begin. */
  readonly begin?: Begin;
  readonly isAway?: boolean;
}

/** What `look` comes to for an agent that has one environment, in which there is one folder. */
const look = ({ begin, isAway = false }: World) =>
  Effect.gen(function* () {
    const place = yield* (yield* Places).named(THREAD.id, undefined);
    return yield* place.look(["git", "ls-files"]);
  }).pipe(
    Effect.provide(
      PlacesLive.pipe(
        Layer.provide([
          WithoutDatabase,
          Layer.mock(ComputerLinks, {
            transport: () => () => Promise.reject(new Error("There are no computers here")),
          }),
          Layer.mock(WorkspaceFiles, {}),
          Layer.mock(Shell, {}),
          Layer.mock(Terminals, {}),
          Layer.mock(EnvironmentShells, {}),
          Layer.mock(Threads, { get: () => Effect.succeed(THREAD) }),
          Layer.mock(Projects, {
            // SAFETY: that is all by which the environment of a call is found.
            equipped: () =>
              Effect.succeed({ environments: [NIMBUS], settings: { mains: new Map() } } as unknown as Equipped),
          }),
          Layer.mock(Folders, { beginOf: () => Effect.succeed(begin) }),
          Layer.mock(Machines, {
            copies: () => Effect.succeed("always"),
            gives: () => Effect.succeed([]),
            use: () =>
              isAway
                ? new EnvironmentUnavailable({ environment: "nimbus", reason: "Unreachable", detail: "nobody answers" })
                : Effect.void,
          }),
          Layer.mock(EnvironmentFiles, {
            entry: (_environment, path) =>
              // SAFETY: only its kind is looked at.
              Effect.succeed(path === REPOSITORY ? ({ kind: "directory" } as never) : undefined),
          }),
          Layer.mock(EnvironmentPrograms, {
            print: (_environment, _argv, { cwd }) =>
              Effect.succeed({ exitCode: 0, text: `from ${cwd}`, isCut: false, error: "" }),
          }),
        ]),
      ),
    ),
  );

it.effect("looks around where commands begin", () =>
  Effect.gen(function* () {
    const { text } = yield* look({ begin: { path: REPOSITORY, isOfProject: true } });
    expect(text).toBe(`from ${REPOSITORY}`);
  }),
);

it.effect("has nothing to look in without a folder, or where that is gone", () =>
  Effect.gen(function* () {
    const gone = { path: "/home/mira/gone", isOfProject: true };
    for (const world of [{}, { begin: gone }]) {
      expect((yield* Effect.flip(look(world))).message).toContain("goes through the folder of the project");
    }
  }),
);

it.effect("says why an environment cannot be looked into, and not that it has no folder", () =>
  Effect.gen(function* () {
    const { message } = yield* Effect.flip(look({ begin: { path: REPOSITORY, isOfProject: true }, isAway: true }));
    expect(message).toContain("nobody answers");
  }),
);
