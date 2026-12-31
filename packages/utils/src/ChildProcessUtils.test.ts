import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ChildProcessUtils from "./ChildProcessUtils.ts";

layer(NodeServices.layer)("what a program printed", (it) => {
  it.effect("keeps both streams and the exit code even on failure", () =>
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const command = ChildProcess.make("sh", ["-c", "printf out; printf err >&2; exit 7"]);
      const { all, exitCode } = yield* spawner.spawn(command).pipe(ChildProcessUtils.collectAll);
      expect(all).toContain("out");
      expect(all).toContain("err");
      expect(exitCode).toBe(7);
      expect(yield* spawner.spawn(command).pipe(ChildProcessUtils.collectOutputs)).toEqual({
        stdout: "out",
        stderr: "err",
        exitCode: 7,
      });
    }),
  );

  it.effect("drains a full error pipe but returns only stdout, unchanged", () =>
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const command = ChildProcess.make("sh", ["-c", "head -c 1048576 /dev/zero >&2; echo ' море '"]);
      expect(yield* spawner.spawn(command).pipe(ChildProcessUtils.checkedText("sh"))).toBe(" море \n");
    }),
  );

  it.effect("reports a failed program without its output", () =>
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const command = ChildProcess.make("sh", ["-c", "echo private; echo private >&2; exit 9"]);
      const error = yield* spawner.spawn(command).pipe(ChildProcessUtils.checkedText("sh"), Effect.flip);
      expect(error).toMatchObject({ _tag: "ProgramFailed", message: "sh ended with 9" });
    }),
  );
});
