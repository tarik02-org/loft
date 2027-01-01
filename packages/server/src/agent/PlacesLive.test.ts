import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { CallId } from "@loft/domain/CallId";
import type { CommandShell } from "@loft/domain/CommandShell";
import type { Environment } from "@loft/domain/Environment";
import { EnvironmentId, EnvironmentUnavailable } from "@loft/domain/Environment";
import type { ProjectFolder } from "@loft/domain/ProjectFolder";
import { threadOf } from "@loft/domain/testing/threads";
import { NO_ZONE } from "@loft/domain/Zones";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { NOTHING_GIVEN } from "../credentials/given.ts";
import { ComputerLinks } from "../environments/ComputerLinks.ts";
import { EnvironmentFiles } from "../environments/EnvironmentFiles.ts";
import { EnvironmentPrograms } from "../environments/EnvironmentPrograms.ts";
import { EnvironmentShells } from "../environments/EnvironmentShells.ts";
import { LocalSandbox } from "../environments/LocalSandbox.ts";
import type { LocalSandboxOutcome, LocalSandboxRequest } from "../environments/LocalSandbox.ts";
import { WorkspaceFiles } from "../files/WorkspaceFiles.ts";
import { Folders } from "../folders/Folders.ts";
import type { Begin } from "../folders/Folders.ts";
import { Machines } from "../machines/Machines.ts";
import { Projects } from "../projects/Projects.ts";
import type { Equipped } from "../projects/Projects.ts";
import { Shell } from "../shell/Shell.ts";
import { Terminals } from "../terminals/Terminals.ts";
import type { RunCommand } from "../terminals/Terminals.ts";
import { Threads } from "../threads/Threads.ts";
import { Places } from "./Places.ts";
import { PlacesLive } from "./PlacesLive.ts";
import { InSandbox } from "./sandbox.ts";

const NIMBUS: Environment = {
  id: EnvironmentId.make("nimbus-id"),
  name: "nimbus",
  target: { _tag: "Ssh", host: "nimbus" },
  zones: NO_ZONE,
};
const LOCAL: Environment = {
  id: EnvironmentId.make("local-id"),
  name: "local",
  target: { _tag: "Local" },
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
          Layer.mock(LocalSandbox, {
            isLocalMode: false,
            command: () =>
              Effect.succeed({
                _tag: "Unavailable",
                reason: "none",
                canTryBubblewrap: true,
              } satisfies LocalSandboxOutcome),
          }),
          Layer.mock(WorkspaceFiles, {}),
          Layer.mock(Shell, {}),
          Layer.mock(Terminals, {}),
          Layer.mock(EnvironmentShells, {}),
          Layer.mock(Threads, { get: () => Effect.succeed(THREAD), meta: () => Effect.succeed(THREAD) }),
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
                ? new EnvironmentUnavailable({
                    environment: "nimbus",
                    reason: { _tag: "Unreachable" },
                    detail: "nobody answers",
                  })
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

interface LocalRunWorld {
  readonly isLocalMode: boolean;
  readonly outcome: LocalSandboxOutcome;
  readonly readOnly?: boolean;
  readonly inPlaceOfBash?: CommandShell | undefined;
}

const runLocal = ({ isLocalMode, outcome, readOnly = false, inPlaceOfBash }: LocalRunWorld) => {
  const ran: Array<RunCommand> = [];
  const asked: Array<LocalSandboxRequest> = [];
  return Effect.gen(function* () {
    const place = yield* (yield* Places).named(THREAD.id, undefined);
    const result = yield* place
      .run(
        {
          command: "echo hi",
          isInteractive: false,
          given: NOTHING_GIVEN,
        },
        { callId: CallId.make("call-1"), inScript: false, output: () => {}, resumes: () => false },
      )
      .pipe(Effect.provideService(InSandbox, readOnly));
    return { result, ran, asked };
  }).pipe(
    Effect.provide(
      PlacesLive.pipe(
        Layer.provide([
          WithoutDatabase,
          Layer.mock(ComputerLinks, {
            traceless: () => Effect.undefined,
            transport: () => () => Promise.reject(new Error("There are no computers here")),
          }),
          Layer.mock(LocalSandbox, {
            isLocalMode,
            command: (_environment, request) => {
              asked.push(request);
              return Effect.succeed(outcome);
            },
          }),
          Layer.mock(WorkspaceFiles, {}),
          Layer.mock(Shell, {}),
          Layer.mock(Terminals, {
            hasRun: () => Effect.succeed(false),
            run: (options) => {
              ran.push(options);
              return Effect.succeed({ output: "hi\n", exitCode: 0 });
            },
          }),
          Layer.mock(EnvironmentShells, {
            inPlaceOfBash: () => Effect.succeed(inPlaceOfBash),
          }),
          Layer.mock(Threads, { get: () => Effect.succeed(THREAD), meta: () => Effect.succeed(THREAD) }),
          Layer.mock(Projects, {
            // SAFETY: only environments and mains are read by PlacesLive.
            equipped: () =>
              Effect.succeed({ environments: [LOCAL], settings: { mains: new Map() } } as unknown as Equipped),
          }),
          Layer.mock(Folders, {
            beginOf: () => Effect.succeed({ path: REPOSITORY, isOfProject: true }),
            list: () =>
              Effect.succeed([
                // SAFETY: only environmentId and path are read by PlacesLive.
                { environmentId: LOCAL.id, path: "/home/mira/extra" } as unknown as ProjectFolder,
              ]),
          }),
          Layer.mock(Machines, {
            copies: () => Effect.succeed("always"),
            gives: () => Effect.succeed([]),
            use: () => Effect.void,
          }),
          Layer.mock(EnvironmentFiles, {
            entry: () =>
              // SAFETY: only kind is checked.
              Effect.succeed({ kind: "directory" } as never),
          }),
          Layer.mock(EnvironmentPrograms, {
            print: () => Effect.succeed({ exitCode: 1, text: "", isCut: false, error: "not run" }),
          }),
        ]),
      ),
    ),
  );
};

it.effect("runs local-mode commands through the OS sandbox with only current project folders", () =>
  Effect.gen(function* () {
    const argv = ["/opt/loft/link/loft", "sandbox", "run", "--write", "/home/mira/extra", "--"];
    const { result, ran, asked } = yield* runLocal({
      isLocalMode: true,
      outcome: { _tag: "Ready", argv },
    });
    // `beginOf` returned REPOSITORY (e.g. a cached former main folder or default folder), which is NOT in `folders.list`.
    expect(asked).toEqual([{ readOnly: false, folders: ["/home/mira/extra"], cwd: REPOSITORY }]);
    expect(ran[0]?.within).toEqual(argv);
    expect(result.note).toBeUndefined();
  }),
);

it.effect("falls back with a clear note when a local-mode sandbox prerequisite is missing", () =>
  Effect.gen(function* () {
    const { result, ran } = yield* runLocal({
      isLocalMode: true,
      outcome: {
        _tag: "Unavailable",
        reason: "Install bubblewrap first. Loft Link needs it to run agents in a sandbox",
        canTryBubblewrap: false,
      },
    });
    expect(ran[0]?.within).toBeUndefined();
    expect(result.note).toBe(
      "(Ran without OS sandbox: Install bubblewrap first. Loft Link needs it to run agents in a sandbox.)",
    );
  }),
);

it.effect("does not wrap normal commands on Local outside local-mode", () =>
  Effect.gen(function* () {
    const { ran, asked } = yield* runLocal({
      isLocalMode: false,
      outcome: { _tag: "Ready", argv: ["/bin/loft", "sandbox", "run", "--"] },
    });
    expect(asked).toEqual([]);
    expect(ran[0]?.within).toBeUndefined();
  }),
);

it.effect("refuses Read-only commands on Local when the OS sandbox prerequisite is missing", () =>
  Effect.gen(function* () {
    const failed = yield* Effect.flip(
      runLocal({
        isLocalMode: true,
        readOnly: true,
        outcome: {
          _tag: "Unavailable",
          reason: "Per-command sandboxing isn't supported on Windows yet. Use Loft Link for a Windows sandbox",
          canTryBubblewrap: false,
        },
      }),
    );
    expect(failed.message).toContain("Per-command sandboxing isn't supported on Windows yet");
  }),
);

it.effect("does not grant a former folder to local read-only commands", () =>
  Effect.gen(function* () {
    const { asked } = yield* runLocal({
      isLocalMode: true,
      readOnly: true,
      outcome: { _tag: "Ready", argv: ["loft", "sandbox", "run", "--read-only", "--"] },
    });
    expect(asked).toEqual([{ readOnly: true, folders: ["/home/mira/extra"], cwd: REPOSITORY }]);
  }),
);
