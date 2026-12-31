import { expect, layer } from "@effect/vitest";
import type { Environment } from "@loft/domain/Environment";
import { TerminalId } from "@loft/domain/Terminal";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { EnvironmentConnections } from "../src/environments/EnvironmentConnections.ts";
import { EnvironmentPrograms } from "../src/environments/EnvironmentPrograms.ts";
import { EnvironmentTerminals } from "../src/environments/EnvironmentTerminals.ts";
import { EnvironmentTerminalsLive } from "../src/environments/EnvironmentTerminalsLive.ts";
import { awake, bringProvider, endMachines, folders, made } from "./support/kits/machinery.ts";
import type { Folders } from "./support/kits/machinery.ts";
import { MachinesHere } from "./support/kits/machinesHere.ts";

endMachines();

const homeOf = Effect.fnUntraced(function* (of: Folders, { id }: Environment) {
  return `${(yield* made(of)).find(({ label }) => label === id)?.folder}/home`;
});

/** Where the daemon was put in there. */
const daemonIn = Effect.fnUntraced(function* (home: string) {
  const files = yield* (yield* FileSystem.FileSystem).readDirectory(home, { recursive: true });
  return `${home}/${files.find((name) => name.includes("pi-env-"))}`;
});

/** Runs a command as agents do, to its end. */
const commandIn = Effect.fnUntraced(function* (box: Environment, command: string) {
  const printed: Array<string> = [];
  const terminal = yield* (yield* EnvironmentTerminals).start(box, {
    tag: TerminalId.make(crypto.randomUUID()),
    cwd: null,
    command,
    shell: null,
    readsInput: false,
    env: {},
    onOutput: (bytes) => {
      printed.push(new TextDecoder().decode(bytes));
    },
  });
  const { exitCode } = yield* terminal.exited;
  return { exitCode, text: printed.join("").trim() };
}, Effect.scoped);

layer(Layer.provideMerge(EnvironmentTerminalsLive, MachinesHere), { excludeTestServices: true, timeout: "1 minute" })(
  "the daemon in a sandbox",
  (it) => {
    it.effect("shows only the public sync marker in ps, also after reconnecting", () =>
      Effect.gen(function* () {
        const of = yield* folders();
        yield* bringProvider(of);
        const { box } = yield* awake(of);
        const connections = yield* EnvironmentConnections;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

        const check = Effect.gen(function* () {
          const { pid } = yield* connections.ask(box, (connection) => connection.info());
          const command = yield* spawner.string(ChildProcess.make("ps", ["-ww", "-o", "args=", "-p", String(pid)]));
          expect(command.trim().endsWith(" serve --token 0")).toBe(true);
        });

        yield* check;
        yield* connections.forget(box.id);
        yield* check;
      }),
    );

    it.effect("runs the next command, and loses nothing that ran", () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const of = yield* folders();
        yield* bringProvider(of);
        const { box } = yield* awake(of);
        const home = yield* homeOf(of, box);
        expect(yield* commandIn(box, "echo before")).toEqual({ exitCode: 0, text: "before" });
        const quiet = { stdout: () => {}, stderr: () => {} };
        const talking = yield* (yield* EnvironmentPrograms).open(
          box,
          { argv: ["sh", "-c", "read all; exit 7"] },
          quiet,
        );

        const daemon = yield* daemonIn(home);
        yield* fs.remove(daemon);
        expect(yield* commandIn(box, "echo after")).toEqual({ exitCode: 0, text: "after" });
        // One that was put back by hand is no longer the one that runs.
        yield* fs.copyFile(daemon, `${daemon}.kept`);
        yield* fs.rename(`${daemon}.kept`, daemon);
        expect(yield* commandIn(box, "echo again")).toEqual({ exitCode: 0, text: "again" });

        yield* talking.write(new TextEncoder().encode("done\n"));
        expect(yield* talking.exited).toBe(7);
      }),
    );

    it.effect.each([
      { what: "can't be run", content: undefined },
      { what: "isn't whole", content: "" },
    ])("gets it anew if the one there $what", ({ content }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const of = yield* folders();
        yield* bringProvider(of);
        const { box } = yield* awake(of);
        yield* commandIn(box, "true");
        yield* (yield* EnvironmentConnections).forget(box.id);
        const daemon = yield* daemonIn(yield* homeOf(of, box));
        yield* fs.remove(daemon);
        yield* fs.writeFileString(daemon, content ?? "#!/bin/sh\n");
        yield* fs.chmod(daemon, content === undefined ? 0o600 : 0o700);
        expect(yield* commandIn(box, "echo after")).toEqual({ exitCode: 0, text: "after" });
      }),
    );

    it.effect("has it where nobody clears up", () =>
      Effect.gen(function* () {
        const of = yield* folders();
        yield* bringProvider(of);
        const { box } = yield* awake(of);
        expect(yield* daemonIn(yield* homeOf(of, box))).not.toContain("/.cache/");
      }),
    );
  },
);
