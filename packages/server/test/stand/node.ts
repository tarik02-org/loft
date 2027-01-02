import { waitUntil } from "@loft/domain/testing/waiting";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { isServerWell } from "./health.ts";

const BUNDLE = new URL("../../dist/loft/", import.meta.url).pathname;
const NAMES = new URL("NodeNames.mjs", import.meta.url).href;

/** Longer than a server waits for its answers, which is a minute. */
const LONGEST_STOP = "90 seconds";

interface Running {
  readonly pid: number;
  readonly scope: Scope.Closeable;
  readonly handle: ChildProcessSpawner.ChildProcessHandle;
}

/** One server as it is shipped, on a host of its own as far as Loft can tell: what the launcher of the bundle starts. */
export const makeNode = Effect.fn("makeNode")(function* ({
  name,
  port,
  dataDir,
  names,
  variables,
}: {
  readonly name: string;
  readonly port: number;
  readonly dataDir: string;
  /** Where names lead from here. */
  readonly names: Readonly<Record<string, string>>;
  readonly variables: Readonly<Record<string, string>>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const all = yield* Effect.scope;
  const running = yield* Ref.make<Running | undefined>(undefined);
  let log = "";

  const env = {
    PATH: process.env["PATH"],
    HOME: dataDir,
    NODE_OPTIONS: `--import=${NAMES}`,
    STAND_NAMES: JSON.stringify(names),
    LOFT_WEB_DIR: `${BUNDLE}web`,
    LOFT_LINK_DIR: `${BUNDLE}link`,
    LOFT_PLUGINS_DIR: `${BUNDLE}plugins`,
    LOFT_DATA_DIR: dataDir,
    LOFT_HOST: "127.0.0.1",
    LOFT_PORT: String(port),
    ...variables,
  };

  const isWell = isServerWell({ host: "127.0.0.1", port }, "2 seconds");

  /** The launcher and the server that it has started: all that runs on this host. */
  const pids = Effect.fnUntraced(function* () {
    const launcher = (yield* Ref.get(running))?.pid;
    if (launcher === undefined) {
      return [];
    }
    const children = yield* Effect.orElseSucceed(
      fs.readFileString(`/proc/${launcher}/task/${launcher}/children`),
      () => "",
    );
    return [
      launcher,
      ...children
        .trim()
        .split(/\s+/)
        .flatMap((pid) => (pid === "" ? [] : [Number(pid)])),
    ];
  });
  const signal = Effect.fnUntraced(function* (what: NodeJS.Signals) {
    for (const pid of yield* pids()) {
      // One may end with the other, before it is its turn.
      yield* Effect.ignore(Effect.try(() => process.kill(pid, what)));
    }
  });

  const begin = Effect.fn("Node.begin")(function* () {
    const scope = yield* Scope.fork(all);
    const command = ChildProcess.make(process.execPath, [`${BUNDLE}server/launcher.mjs`], { env, extendEnv: false });
    const handle = yield* spawner.spawn(command).pipe(Scope.provide(scope), Effect.orDie);
    yield* Ref.set(running, { pid: Number(handle.pid), scope, handle });
    // Before the spawner asks it to end, which one that is paused does not hear.
    yield* Scope.addFinalizer(scope, signal("SIGKILL"));
    yield* handle.all.pipe(
      Stream.decodeText(),
      Stream.runForEach((text) =>
        Effect.sync(() => {
          log += text;
        }),
      ),
      Effect.ignore,
      Effect.forkIn(scope),
    );
  });

  const start = Effect.fn("Node.start")(function* () {
    yield* begin();
    yield* isWell.pipe(
      waitUntil(`${name} to be ready`, (well) => well),
      Effect.timeoutOrElse({
        duration: "2 minutes",
        orElse: () => Effect.die(new Error(`${name} did not start: ${Excerpt.end(log, 4000)}`)),
      }),
    );
  });

  const end = Effect.fnUntraced(function* () {
    const now = yield* Ref.getAndSet(running, undefined);
    yield* now === undefined ? Effect.void : Scope.close(now.scope, Exit.void);
  });

  /** As when the host loses its power. */
  const kill = Effect.fn("Node.kill")(function* () {
    yield* signal("SIGKILL");
    yield* end();
  });
  const stateOf = (pid: number) =>
    Effect.map(
      Effect.orElseSucceed(fs.readFileString(`/proc/${pid}/status`), () => ""),
      (text) => /State:\s+(\w)/.exec(text)?.[1],
    );
  const pause = Effect.fn("Node.pause")(function* () {
    const here = yield* pids();
    yield* signal("SIGSTOP");
    yield* Effect.forEach(here, stateOf).pipe(
      waitUntil(`${name} to stand still`, (states) => states.length >= 2 && states.every((state) => state === "T")),
      Effect.timeoutOrElse({ duration: "5 seconds", orElse: () => Effect.die(new Error(`${name} was not paused`)) }),
    );
  });
  const goOn = Effect.fn("Node.goOn")(() => signal("SIGCONT"));
  /** As whoever looks after it does, and waits until it is gone. */
  const stop = Effect.fn("Node.stop")(function* () {
    const now = yield* Ref.get(running);
    if (now !== undefined) {
      process.kill(now.pid, "SIGTERM");
      const isGone = yield* Effect.exit(now.handle.exitCode).pipe(Effect.timeoutOption(LONGEST_STOP));
      yield* kill();
      yield* Option.isSome(isGone) ? Effect.void : Effect.die(new Error(`${name} did not stop in ${LONGEST_STOP}`));
    }
  });

  /** In megabytes, all that runs on this host. */
  const memory = Effect.fn("Node.memory")(function* () {
    const sizes = yield* Effect.forEach(yield* pids(), (pid) =>
      Effect.map(
        Effect.orElseSucceed(fs.readFileString(`/proc/${pid}/status`), () => ""),
        (text) => Number(/VmRSS:\s+(\d+)/.exec(text)?.[1] ?? 0) / 1024,
      ),
    );
    return sizes.map(Math.round);
  });

  yield* Effect.addFinalizer(() => Effect.ignore(kill()));
  return { name, place: { host: "127.0.0.1", port }, dataDir, start, kill, pause, goOn, stop, memory, log: () => log };
});
export type Node = Effect.Success<ReturnType<typeof makeNode>>;
