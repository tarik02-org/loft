import type { Environment, Status } from "@loft/domain/Environment";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Scope from "effect/Scope";

import { DataDirectory } from "../site/DataDirectory.ts";
import { serviceFolder } from "../site/ownComputer.ts";
import { EnvironmentConnections } from "./EnvironmentConnections.ts";
import { EnvironmentPrograms } from "./EnvironmentPrograms.ts";
import { LocalSandbox, localSandboxArgs } from "./LocalSandbox.ts";
import { ProgramFiles } from "./ProgramFiles.ts";

const TRYING = { cwd: "~", timeout: Duration.seconds(20), maxSize: 2000 };
const MISSING_PROGRAM = "the sandbox runner (loft) is not available in this build";

const cleanReason = (text: string): string => text.trim().replace(/^error:\s*/i, "");

export const makeLocalSandbox = Effect.fn("makeLocalSandbox")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const scope = yield* Effect.scope;
  const files = yield* ProgramFiles;
  const programs = yield* EnvironmentPrograms;
  const connections = yield* EnvironmentConnections;
  const { path: dataDir } = yield* DataDirectory;
  const serviceDir = Option.getOrUndefined(yield* serviceFolder);
  const isLocalMode = serviceDir !== undefined;
  let verifiedProgram: string | undefined;

  const ensureTmp = yield* Effect.cached(
    fs.makeTempDirectoryScoped({ prefix: "loft-local-sandbox-" }).pipe(
      Scope.provide(scope),
      Effect.orElseSucceed(() => undefined),
    ),
  );

  const checkProgram = Effect.fnUntraced(function* (environment: Environment, { os, arch }: Status) {
    const found = yield* Effect.result(files.local("loft", { system: os, arch }));
    const program = Result.getOrUndefined(found);
    if (program === undefined) {
      const reason = Result.isFailure(found) ? found.failure.detail : MISSING_PROGRAM;
      return { _tag: "Unavailable" as const, reason, canTryBubblewrap: os === "linux" };
    }
    if (verifiedProgram === program) {
      return { _tag: "Ready" as const, program };
    }
    const checked = yield* programs.print(environment, [program, "sandbox", "check"], TRYING).pipe(
      Effect.map((printed) => ({ _tag: "Ran" as const, printed })),
      Effect.catchTag("FileFailed", ({ message }) => Effect.succeed({ _tag: "Missing" as const, message })),
    );
    if (checked._tag === "Missing") {
      return { _tag: "Unavailable" as const, reason: checked.message, canTryBubblewrap: os === "linux" };
    }
    if (checked.printed.exitCode !== 0) {
      const reason =
        cleanReason(checked.printed.error) || cleanReason(checked.printed.text) || "the OS sandbox check failed";
      return { _tag: "Unavailable" as const, reason, canTryBubblewrap: false };
    }
    verifiedProgram = program;
    return { _tag: "Ready" as const, program };
  });

  const command: LocalSandbox["Service"]["command"] = Effect.fn("LocalSandbox.command")(function* (
    environment,
    { readOnly, folders, cwd },
  ) {
    const computer = yield* connections.status(environment);
    const status = yield* checkProgram(environment, computer);
    if (status._tag === "Unavailable") {
      return status;
    }
    const { home, os } = computer;
    const expand = (folder: string) => PosixPath.expandHome(folder, home);
    const tmp = readOnly ? undefined : yield* ensureTmp;
    const argv = localSandboxArgs({
      program: status.program,
      os,
      readOnly,
      write: folders.map(expand),
      read: os === "windows" ? [] : [home],
      deny: [dataDir, ...(serviceDir === undefined ? [] : [serviceDir])],
      cwd: cwd === undefined ? undefined : expand(cwd),
      tmp,
    });
    return { _tag: "Ready", argv };
  });

  return LocalSandbox.of({ isLocalMode, command });
});

export const LocalSandboxLive = Layer.effect(LocalSandbox, makeLocalSandbox());
