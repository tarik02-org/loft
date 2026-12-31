import type { Environment } from "@loft/domain/Environment";
import { TemplateId } from "@loft/domain/Template";
import { EnvironmentId } from "@loft/domain/Environment";
import { NO_ZONE } from "@loft/domain/Zones";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import type { LocalSandboxOutcome } from "../environments/LocalSandbox.ts";
import { FileFailed } from "../environments/EnvironmentFiles.ts";
import type { PrintOptions } from "../environments/EnvironmentPrograms.ts";
import { sandboxesFor, sandboxIn } from "./sandbox.ts";

const studio: Environment = {
  id: EnvironmentId.make("00000000-0000-4000-8000-000000000001"),
  name: "studio",
  target: { _tag: "Local" },
  zones: NO_ZONE,
};

/** What a shell in a sandbox prints and says of itself. */
const runIn = Effect.fnUntraced(function* (sandbox: ReadonlyArray<string>, cwd: string, command: string) {
  const [program = "", ...args] = sandbox;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  return yield* spawner.string(
    ChildProcess.make(program, [...args, "bash", "-c", `{ ${command}; } 2>&1; echo "ended $?"`], {
      cwd,
      extendEnv: true,
    }),
  );
});
/** A folder of a project with a file, and one beside it that is not of the project. */
const workplace = Effect.fnUntraced(function* (directory = "/var/tmp") {
  const fs = yield* FileSystem.FileSystem;
  const top = yield* fs.makeTempDirectoryScoped({ directory, prefix: "loft-sandbox-" });
  const [project, beside] = [`${top}/port`, `${top}/beside`];
  yield* Effect.forEach([project, beside], (folder) => fs.makeDirectory(folder));
  yield* fs.writeFileString(`${project}/tide.txt`, "six\n");
  yield* fs.writeFileString(`${beside}/note.txt`, "seven\n");
  return { fs, project, beside };
});

layer(NodeServices.layer)("a sandbox", (it) => {
  it.effect("lets a command write where the project is and in /tmp, and keeps none of it", () =>
    Effect.gen(function* () {
      const { fs, project } = yield* workplace();
      const [layered = []] = sandboxesFor([project]);
      const mark = `/tmp/loft-${project.split("-").at(-1)?.replace("/", "-")}`;
      const said = yield* runIn(
        layered,
        project,
        `echo eight > tide.txt && echo new > made.txt && echo x > ${mark} && cat tide.txt made.txt`,
      );
      expect(said).toBe("eight\nnew\nended 0\n");
      expect(yield* fs.readDirectory(project)).toEqual(["tide.txt"]);
      expect(yield* fs.readFileString(`${project}/tide.txt`)).toBe("six\n");
      expect(yield* fs.exists(mark)).toBe(false);
    }),
  );

  it.effect("does so for folders within /tmp, and for one within another", () =>
    Effect.gen(function* () {
      for (const directory of ["/tmp", "/var/tmp"]) {
        const { fs, project } = yield* workplace(directory);
        yield* fs.makeDirectory(`${project}/pier`);
        const [layered = []] = sandboxesFor([project, `${project}/pier`]);
        expect(yield* runIn(layered, project, "echo x > pier/x && echo y > y && cat pier/x y")).toBe("x\ny\nended 0\n");
        expect(yield* fs.readDirectory(project)).toEqual(expect.arrayContaining(["pier", "tide.txt"]));
        expect(yield* fs.exists(`${project}/y`)).toBe(false);
      }
    }),
  );

  it.effect("can read all else and write none of it, and has no network", () =>
    Effect.gen(function* () {
      const { project, beside } = yield* workplace();
      for (const sandbox of sandboxesFor([project])) {
        const said = yield* runIn(sandbox, project, `cat ${beside}/note.txt; echo no > ${beside}/note.txt`);
        expect(said).toMatch(/^seven\n.*Read-only file system\nended 1\n$/s);
        const networks = yield* runIn(sandbox, project, "ls /sys/class/net; tail -n +3 /proc/net/dev | cut -d: -f1");
        expect(networks.trim().split("\n").at(-2)?.trim()).toBe("lo");
        expect(yield* runIn(sandbox, project, "ls /run | grep -v current-system")).toBe("ended 1\n");
      }
    }),
  );

  it.effect("writes nothing in the project where bubblewrap has no layers", () =>
    Effect.gen(function* () {
      const { project } = yield* workplace();
      const plain = sandboxesFor([project])[1] ?? [];
      expect(yield* runIn(plain, project, "cat tide.txt; echo eight > tide.txt")).toMatch(
        /^six\n.*Read-only file system\nended 1\n$/s,
      );
      expect(yield* runIn(plain, project, "echo x > /tmp/x && cat /tmp/x")).toBe("x\nended 0\n");
    }),
  );
});

const printing = (answers: ReadonlyArray<number | "missing">) => (tried: Array<ReadonlyArray<string>>) => ({
  print: (_at: Environment, argv: ReadonlyArray<string>, _options: PrintOptions) => {
    const answer = answers[tried.length] ?? 1;
    tried.push(argv);
    return answer === "missing"
      ? Effect.fail(new FileFailed({ message: "bwrap did not run" }))
      : Effect.succeed({ exitCode: answer, text: "", isCut: false, error: "bwrap: No permissions" });
  },
  traceless: () => Effect.undefined,
});
/** A computer of Loft Link that says this of itself. */
const computer: Environment = { ...studio, target: { _tag: "Computer" } };
const having = (answers: ReadonlyArray<number>, words: ReadonlyArray<string>) => ({
  ...printing(answers)([]),
  traceless: () => Effect.succeed(words),
});
/** What the agent is told where there is none. */
const why = (has: Parameters<typeof sandboxIn>[0], at = studio) =>
  Effect.map(Effect.flip(sandboxIn(has, at, [])), ({ message }) => message);

layer(NodeServices.layer)("what an environment has of it", (it) => {
  it.effect("is the one with layers, or the one without if that is all there is", () =>
    Effect.gen(function* () {
      const [layered, plain] = sandboxesFor(["/w/port"]);
      expect(yield* sandboxIn(printing([0])([]), studio, ["/w/port"])).toEqual(layered);
      expect(yield* sandboxIn(printing([1, 0])([]), studio, ["/w/port"])).toEqual(plain);
    }),
  );

  it.effect("tells the agent why there is none, and what to do instead", () =>
    Effect.gen(function* () {
      expect(yield* why(printing(["missing"])([]))).toBe(
        "Commands run in a sandbox on this level, and studio has none: bubblewrap is not installed there. Look around with `look` and `read`.",
      );
      const box: Environment = {
        ...studio,
        target: { _tag: "Made", templateId: TemplateId.make("00000000-0000-4000-8000-000000000002") },
      };
      expect(yield* why(printing(["missing"])([]), box)).toContain("the setup script of its template can install");
      expect(yield* why(printing([1, 1])([]))).toContain("bwrap: No permissions");
    }),
  );

  it.effect("is what a computer of Loft Link says itself, if it can", () =>
    Effect.gen(function* () {
      const own = ["/home/kim/loft", "link", "traceless", "--"];
      expect(yield* sandboxIn(having([0], own), computer, ["/w/port"])).toEqual(own);
      expect(yield* why(having([1], own), computer)).toContain("No permissions");
      expect(yield* why(printing([0])([]), computer)).toContain("Loft Link cannot make one there");
    }),
  );

  it.effect("uses the local OS sandbox runner for Local environments and reports platform prerequisites", () =>
    Effect.gen(function* () {
      const runner = ["/opt/loft/link/loft", "sandbox", "run", "--read-only", "--write", "/w/port", "--"];
      const withLocal = (outcome: LocalSandboxOutcome, answers: ReadonlyArray<number | "missing"> = []) => ({
        ...printing(answers)([]),
        local: { command: () => Effect.succeed(outcome) },
      });
      expect(yield* sandboxIn(withLocal({ _tag: "Ready", argv: runner }), studio, ["/w/port"])).toEqual(runner);
      expect(
        yield* why(
          withLocal({
            _tag: "Unavailable",
            reason: "The sandbox isn't set up on this computer yet",
            isMissingProgram: false,
          }),
        ),
      ).toContain("The sandbox isn't set up on this computer yet");
      if (process.platform === "linux") {
        const [layered] = sandboxesFor(["/w/port"]);
        expect(
          yield* sandboxIn(
            withLocal({ _tag: "Unavailable", reason: "missing runner", isMissingProgram: true }, [0]),
            studio,
            ["/w/port"],
          ),
        ).toEqual(layered);
      }
    }),
  );
});
