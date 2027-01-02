import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Connection, localDaemon, RemoteExecutionEnv } from "@earendil-works/pi-env";
import { expect, layer } from "@effect/vitest";
import { EnvironmentId } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import * as Terminal from "@loft/domain/Terminal";
import { NO_ZONE } from "@loft/domain/Zones";
import { printedText } from "@loft/plugin/server/EnvironmentProvider";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { EnvironmentConnections } from "../src/environments/EnvironmentConnections.ts";
import { EnvironmentFiles } from "../src/environments/EnvironmentFiles.ts";
import { EnvironmentFilesLive } from "../src/environments/EnvironmentFilesLive.ts";
import { EnvironmentPrograms } from "../src/environments/EnvironmentPrograms.ts";
import { EnvironmentProgramsLive } from "../src/environments/EnvironmentProgramsLive.ts";
import { EnvironmentShells } from "../src/environments/EnvironmentShells.ts";
import { EnvironmentShellsLive } from "../src/environments/EnvironmentShellsLive.ts";
import { EnvironmentTerminals } from "../src/environments/EnvironmentTerminals.ts";
import type { StartTerminal } from "../src/environments/EnvironmentTerminals.ts";
import { EnvironmentTerminalsLive } from "../src/environments/EnvironmentTerminalsLive.ts";

const PC: Environment = {
  id: EnvironmentId.make("pc"),
  name: "pc",
  target: { _tag: "Local" },
  zones: NO_ZONE,
};

/** What an environment has of programs, in a folder of its own: scripts, or links to what this computer has. */
type Programs = (folder: string) => Readonly<Record<string, { readonly script: string } | { readonly link: string }>>;

const add = Effect.fnUntraced(function* (path: string, what: ReturnType<Programs>[string]) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(path.slice(0, path.lastIndexOf("/")), { recursive: true });
  yield* "link" in what
    ? fs.symlink(what.link, path)
    : fs.writeFileString(path, `#!/bin/sh\n${what.script}\n`, { mode: 0o755 });
});
/** This computer as one with another system and other programs, those in `bin` of which are in its `PATH`. */
const computer = (os: "linux" | "windows", programs: Programs) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const folder = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      yield* fs.makeDirectory(`${folder}/bin`);
      yield* Effect.forEach(Object.entries(programs(folder)), ([name, what]) => add(`${folder}/${name}`, what));
      // A pnpm patch puts `=` in the path, which `env` takes for another assignment.
      yield* fs.symlink(localDaemon(), `${folder}/pi-env`);
      const connection = yield* Effect.acquireRelease(
        Effect.sync(
          () =>
            new Connection({
              command: [
                "/usr/bin/env",
                `PATH=${folder}/bin${os === "linux" ? ":/usr/bin:/bin" : ""}`,
                `${folder}/pi-env`,
              ],
            }),
        ),
        (made) => Effect.promise(() => made.close()),
      );
      return Layer.provideMerge(
        EnvironmentFilesLive,
        Layer.mergeAll(EnvironmentTerminalsLive, EnvironmentProgramsLive),
      ).pipe(
        Layer.provideMerge(EnvironmentShellsLive),
        Layer.provide(
          Layer.mock(EnvironmentConnections, {
            files: () => Effect.succeed(new RemoteExecutionEnv({ connection, id: PC.id, cwd: folder })),
            renewed: () => Effect.undefined,
            opened: () => Effect.succeed({ connection, home: folder, personHome: folder, os }),
          }),
        ),
      );
    }),
  );

const BASH = { link: "/bin/bash" };
const GIT = (folder: string) => ({ script: `echo '${folder}/Git/usr/bin/sh.exe'` });

/** The same program, which says nothing the first time. */
const secondTime = ({ script }: { readonly script: string }, mark: string) => ({
  script: `[ -e ${mark} ] || { : > ${mark}; exit 0; }\n${script}`,
});

/** What it printed and how it ended. */
const ran = Effect.fnUntraced(function* (start: Pick<StartTerminal, "command"> & Partial<StartTerminal>) {
  const terminals = yield* EnvironmentTerminals;
  const shown = printedText({ most: 10_000 });
  const terminal = yield* terminals.start(PC, {
    tag: Terminal.TerminalId.make(crypto.randomUUID()),
    cwd: null,
    shell: null,
    readsInput: false,
    env: {},
    onOutput: shown.take,
    ...start,
  });
  const { exitCode } = yield* terminal.exited;
  return { exitCode, text: shown.whole().text.replaceAll("\r\n", "\n") };
});
/**
 * What a command writes into the file `$SAID`. On Windows nothing marks the end of what is printed, and on a busy machine
 * the daemon may lose it: `endMark.ts`.
 */
const written = Effect.fnUntraced(function* <E, R>(
  run: (env: Readonly<Record<"SAID", string>>) => Effect.Effect<number, E, R>,
) {
  const fs = yield* FileSystem.FileSystem;
  const file = yield* fs.makeTempFileScoped();
  const exitCode = yield* run({ SAID: file });
  return { exitCode, text: yield* fs.readFileString(file) };
});
const writtenBy = (start: Parameters<typeof ran>[0]) =>
  written(({ SAID }) => Effect.map(ran({ ...start, env: { SAID: Redacted.make(SAID) } }), ({ exitCode }) => exitCode));
const names = Effect.map(
  Effect.flatMap(EnvironmentShells, (shells) => shells.found(PC)),
  (all) => all.map(({ name }) => name),
);

/** Longer than what Bash of Git takes as an argument. */
const LONG = `# ${"tide ".repeat(2000)}`;

const Services = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);

layer(Services, { excludeTestServices: true })("the shells of an environment", (it) => {
  // Bash by another name says that name, and reads a command as Zsh and most others do.
  const unix = computer("linux", () => ({ "bin/zsh": BASH, "opt/odd": BASH }));

  it.effect("run a command whole, without anything to read, and end as it did", () =>
    Effect.gen(function* () {
      const { path } = yield* (yield* EnvironmentShells).named(PC, "zsh");
      const command = `${LONG}\ncat; echo "$0" 'it'"'"'s' "привіт"\nexit 3`;
      expect(yield* ran({ command, shell: path })).toEqual({ exitCode: 3, text: `${path} it's привіт\n` });
    }).pipe(Effect.scoped, Effect.provide(unix)),
  );

  it.effect("begin for a person who chose one", () =>
    Effect.gen(function* () {
      const { path } = yield* (yield* EnvironmentShells).named(PC, "zsh");
      const terminals = yield* EnvironmentTerminals;
      const shown = printedText({ most: 10_000 });
      const terminal = yield* terminals.start(PC, {
        tag: Terminal.TerminalId.make(crypto.randomUUID()),
        cwd: null,
        command: null,
        shell: path,
        readsInput: true,
        env: {},
        onOutput: shown.take,
      });
      yield* terminal.write('echo "is $SHELL"; exit\n');
      yield* terminal.exited;
      expect(shown.whole().text).toContain(`is ${path}`);
    }).pipe(Effect.scoped, Effect.provide(unix)),
  );

  it.effect(
    "are found by their names, also just installed, or by a path, and those that are not there are refused",
    () =>
      Effect.gen(function* () {
        const shells = yield* EnvironmentShells;
        const { path: zsh } = yield* shells.named(PC, "zsh");
        const folder = zsh.replace("/bin/zsh", "");
        const refused = yield* Effect.flip(shells.named(PC, "shoal"));
        expect(refused.message).toMatch(/^pc has no shell "shoal"\. It has: .*\bzsh\b/);
        yield* add(`${folder}/bin/pwsh`, BASH);
        expect(yield* shells.named(PC, "pwsh")).toEqual({ name: "pwsh", path: `${folder}/bin/pwsh` });
        expect(yield* shells.named(PC, "~/opt/odd")).toEqual({ name: "odd", path: `${folder}/opt/odd` });
        expect((yield* Effect.flip(shells.named(PC, "/opt/none"))).message).toContain('no shell "/opt/none"');
      }).pipe(Effect.scoped, Effect.provide(unix)),
  );
});

layer(Services, { excludeTestServices: true })("a command on Windows", (it) => {
  const POWERSHELL = "/mnt/Program Files/PowerShell/7/pwsh.exe";
  const where = { script: `echo '${POWERSHELL}'; echo /mnt/System32/cmd.exe; echo 'INFO: not all' >&2; exit 1` };
  // What stands in for `cmd` says what it was to run.
  const cmd = { script: 'printf "%s\\n" "$LOFT_LINE" > "$SAID"' };

  it.effect("writes a large file on Windows without sh", () =>
    Effect.gen(function* () {
      const files = yield* EnvironmentFiles;
      const size = 3 * 1024 * 1024;
      yield* files.writeFile(PC, "large", ByteSource.fromBytes(new Uint8Array(size)));
      expect((yield* files.openFile(PC, "large", size)).size).toBe(size);
    }).pipe(Effect.scoped, Effect.provide(computer("windows", () => ({})))),
  );

  it.effect("keeps the original if Windows cannot protect the replacement before the first byte", () =>
    Effect.gen(function* () {
      const files = yield* EnvironmentFiles;
      const before = ByteSource.fromBytes(new Uint8Array(1));
      const large = ByteSource.fromBytes(new Uint8Array(3 * 1024 * 1024));
      yield* files.writeFile(PC, "work/private", before);
      yield* files.writeFile(PC, "work/other file", before);

      const refused = yield* Effect.flip(files.writeFile(PC, "work/private", large));
      expect(refused.message).toContain("permissions");
      yield* files.writeFile(PC, "work/other file", large);
      const { entries } = yield* files.folder(PC, "work", 10);
      expect(Object.fromEntries(entries.map(({ name, size }) => [name, size]))).toEqual({
        "other file": large.size,
        private: 1,
      });
    }).pipe(
      Effect.provide(
        computer("windows", (folder) => ({
          "bin/powershell.exe": {
            script: `[ "$LOFT_TARGET" = '${folder}/work/other file' ] && [ -f "$LOFT_BESIDE" ] && [ ! -s "$LOFT_BESIDE" ]`,
          },
        })),
      ),
    ),
  );

  it.effect("lists files to copy from Windows without Unix find", () =>
    Effect.gen(function* () {
      const files = yield* EnvironmentFiles;
      const found = yield* files.filesAt(PC, "bin", 10);
      expect(found.files).toEqual([{ path: "test.exe", size: expect.any(Number), isExecutable: false }]);
    }).pipe(Effect.provide(computer("windows", () => ({ "bin/test.exe": cmd })))),
  );

  it.effect("runs whole in the Bash that comes with Git, also where only `git` is in PATH", () =>
    Effect.gen(function* () {
      const programs = yield* EnvironmentPrograms;
      const command = `${LONG}\nexec > "$SAID"\necho "$0" "\${BASH_VERSION:+is bash}"\necho "\${LOFT_COMMAND-0}"; exit 3`;
      const shown = yield* writtenBy({ command });
      const piped = yield* written((env) =>
        Effect.flatMap(
          programs.openCommand(PC, { command, env }, { stdout: () => {}, stderr: () => {} }),
          ({ exited }) => exited,
        ),
      );
      const said = { exitCode: 3, text: expect.stringMatching(/^\S+\/Git\/bin\/bash\.exe is bash\n0\n$/) };
      expect([shown, piped]).toEqual([said, said]);
      expect(yield* names).toEqual(["bash", "pwsh", "cmd"]);
      expect(yield* (yield* EnvironmentShells).inPlaceOfBash(PC)).toBeUndefined();
    }).pipe(
      Effect.scoped,
      Effect.provide(
        computer("windows", (folder) => ({ "bin/git": GIT(folder), "bin/where.exe": where, "Git/bin/bash.exe": BASH })),
      ),
    ),
  );

  it.effect("runs in PowerShell where there is no Bash, but for what others speak with", () =>
    Effect.gen(function* () {
      const { text } = yield* writtenBy({ command: "Get-Date" });
      expect(text).toContain(`"${POWERSHELL}" -NoLogo -NoProfile -EncodedCommand `);
      expect(text).toMatch(/ <NUL\n$/);
      expect((yield* writtenBy({ command: "Read-Host", readsInput: true })).text).not.toContain("<NUL");
      expect(yield* (yield* EnvironmentShells).inPlaceOfBash(PC)).toEqual({ name: "pwsh", path: POWERSHELL });

      const programs = yield* EnvironmentPrograms;
      const refused = programs.openCommand(PC, { command: "true" }, { stdout: () => {}, stderr: () => {} });
      expect((yield* Effect.flip(refused)).message).toContain("Install it for all users from https://git-scm.com");
    }).pipe(Effect.scoped, Effect.provide(computer("windows", () => ({ "bin/where.exe": where, "bin/cmd.exe": cmd })))),
  );

  it.effect("is not run in another shell because an answer was lost as Bash was looked for", () => {
    return Effect.gen(function* () {
      expect(yield* names).toEqual(["bash", "pwsh", "cmd"]);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        computer("windows", (folder) => ({
          "bin/git": secondTime(GIT(folder), `${folder}/git`),
          "bin/where.exe": secondTime(where, `${folder}/where`),
          "Git/bin/bash.exe": BASH,
        })),
      ),
    );
  });

  it.effect("says what to install where there is no shell at all", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(ran({ command: "true" }));
      expect(error).toMatchObject({ message: expect.stringContaining("Install it for all users") });
    }).pipe(Effect.scoped, Effect.provide(computer("windows", () => ({})))),
  );
});
