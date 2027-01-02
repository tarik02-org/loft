import * as Config from "effect/Config";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { maskText } from "../secrets/mask.ts";
import { GitExited, OutputTooLong } from "./gitFailures.ts";
import type { Remote } from "./GitRemotes.ts";
import { makeGitSignIn } from "./gitSignIn.ts";

export const MEGABYTE = 1024 * 1024;
/** The most that is taken over the network at once, and that is read out of the repository at once. */
export const MAX_PACK = 100 * MEGABYTE;
export const MAX_SAID = 64 * 1024;
/** Shells count file sizes in these, and some in blocks of 1024. Then the limit is twice as high. */
const BLOCK = 512;

/** What of the server's environment `git` needs to reach the network. The rest may be keys. */
const PASSED_ON = [
  "PATH",
  ...["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY"].flatMap((name) => [name, name.toLowerCase()]),
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NIX_SSL_CERT_FILE",
  "GIT_SSL_CAINFO",
  "TMPDIR",
  // As Windows calls them. Without the second, nothing there gets to the network.
  "Path",
  "SystemRoot",
  "TEMP",
];
/** It has neither the shell nor the limit for what somebody may write. */
const isWindows = process.platform === "win32";
const DEFAULT_PATH = "/usr/local/bin:/usr/bin:/bin";

const decoder = new TextDecoder();

type ProcessError = Stream.Error<ChildProcessSpawner.ChildProcessHandle["stdout"]>;

/** Opens repositories that nothing of this server gets into, and that nothing gets out of but what is read. */
export const makeBareRepositories = Effect.fn("makeBareRepositories")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const signIn = yield* makeGitSignIn();
  const passedOn = Object.fromEntries(
    (yield* Effect.forEach(PASSED_ON, (name) =>
      Effect.map(Config.option(Config.String(name)), (value) =>
        Option.isSome(value) ? [[name, value.value] as const] : [],
      ),
    )).flat(),
  );

  const { PATH: path, Path: pathOfWindows, ...others } = passedOn;

  /** An empty repository of its own, which goes with the scope, and `git` commands in it. */
  return Effect.fnUntraced(function* (remote: Omit<Remote, "ref">) {
    const folder = yield* fs.makeTempDirectoryScoped({ prefix: "loft-git-" });
    const repository = `${folder}/repository`;
    const { config, env, hidden } = yield* signIn(remote, folder);
    const settings = [
      "core.hooksPath=/dev/null",
      "credential.helper=",
      "core.askPass=",
      "fetch.recurseSubmodules=false",
      // One pack and no loose files, so that the limit below is one for all of it.
      "fetch.unpackLimit=1",
      "http.lowSpeedLimit=1000",
      "http.lowSpeedTime=30",
      "gc.auto=0",
      "maintenance.auto=false",
      ...config,
    ].flatMap((setting) => ["-c", setting]);

    // The limit of a file's size is the system's: a pack that grows past it ends whoever writes it.
    const limited = isWindows ? [] : ["-c", `ulimit -f ${MAX_PACK / BLOCK}; exec git "$@"`, "sh"];
    const git = (args: ReadonlyArray<string>, input = new Uint8Array()) =>
      ChildProcess.make(isWindows ? "git" : "/bin/sh", [...limited, "--git-dir", repository, ...settings, ...args], {
        cwd: folder,
        extendEnv: false,
        env: {
          ...others,
          PATH: path ?? pathOfWindows ?? DEFAULT_PATH,
          HOME: folder,
          LC_ALL: "C",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_TERMINAL_PROMPT: "0",
          // What is missing is asked for below, all at once.
          GIT_NO_LAZY_FETCH: "1",
          ...env,
        },
        stdin: Stream.succeed(input),
        forceKillAfter: Duration.seconds(2),
      });

    const packs = `${repository}/objects/pack`;
    /** Whether the limit ended a fetch: then what it had is still there. */
    const outgrew = Effect.gen(function* () {
      const names = yield* fs.readDirectory(packs);
      const unfinished = yield* Effect.forEach(
        names.filter((name) => name.startsWith("tmp_pack_")),
        (name) => fs.stat(`${packs}/${name}`),
      );
      return unfinished.some(({ size }) => Number(size) >= MAX_PACK);
    }).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(false)));

    /** `git([...]).pipe(output(MAX_LISTING))`: runs it to its end, failing unless it exits with 0. */
    const output = (most: number) =>
      Effect.fnUntraced(function* (command: ChildProcess.Command) {
        const running = yield* spawner.spawn(command);
        const [printed, said, exitCode] = yield* Effect.all(
          [
            running.stdout.pipe(
              Stream.limitBytes<OutputTooLong | ProcessError, never>(most, () => Stream.fail(new OutputTooLong())),
              Stream.mkUint8Array,
            ),
            running.stderr.pipe(
              Stream.limitBytes<ProcessError, never>(MAX_SAID, () => Stream.empty),
              Stream.mkUint8Array,
            ),
            running.exitCode,
          ],
          { concurrency: "unbounded" },
        );
        return exitCode === 0
          ? printed
          : yield* new GitExited({ exitCode, said: maskText(hidden, decoder.decode(said)), outgrew: yield* outgrew });
      }, Effect.scoped);

    yield* git(["init", "--quiet", "--bare", "--template="]).pipe(output(MAX_SAID), Effect.timeout("10 seconds"));
    return { git, output };
  });
});
export type BareRepository = Effect.Success<ReturnType<Effect.Success<ReturnType<typeof makeBareRepositories>>>>;
