import { sshArguments } from "@earendil-works/pi-env";
import type * as Environment from "@loft/domain/Environment";
import { ENVIRONMENTS } from "@loft/domain/TurnedOff";
import { PortClosed, PortLost } from "@loft/plugin/server/PortConnection";
import type { HostPort, PortConnection } from "@loft/plugin/server/PortConnection";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as RcMap from "effect/RcMap";
import type * as Scope from "effect/Scope";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { makeAgentFolder } from "../credentials/SshAgent.ts";
import { TurnedOff } from "../equipment/TurnedOff.ts";
import { EnvironmentConnections } from "./EnvironmentConnections.ts";
import { reasonOfSsh, unavailable, unreachable } from "./failures.ts";
import { noAnswer } from "./localPort.ts";

/** What `ssh -v` says once others may use its connection, and once such another one is through. */
const IS_HELD = "Entering interactive session";
const IS_THROUGH = "master session id";
/** What it says if it is not. Why, only the connection that it uses says: nobody listens there, or nobody may ask. */
const IS_REFUSED = "Session open refused by peer";
const WHY_REFUSED = "open failed: ";
const IS_FORBIDDEN = `${WHY_REFUSED}administratively prohibited`;
/** These are two programs, and what the second one says may be read before the word of the first. */
const LATE = Duration.seconds(2);

/** Longer than ssh itself waits for a host. */
const PATIENCE = Duration.seconds(20);
/** How long a connection is held that nobody uses. */
const KEPT = Duration.minutes(1);
/** What is kept of what ssh complains of, in characters. */
const LAST_WORDS = 2000;

const lost = (cause: unknown) => new PortLost({ cause });

type OverSsh = Environment.Environment & { readonly target: Environment.SshTarget };

/** A connection that others may use. */
interface Held {
  readonly args: ReadonlyArray<string>;
  readonly hasEnded: () => boolean;
  /** Why it refused to connect to a port. To be asked once for each that it refused. */
  readonly refusal: (port: number) => Effect.Effect<PortClosed | Environment.EnvironmentUnavailable>;
}

/**
 * The one that is held under a key, or a new one if it has ended. One that could not be made is not kept either: the
 * next who asks may be luckier.
 */
const alive = Effect.fnUntraced(function* <K, E>(held: RcMap.RcMap<K, Held, E>, key: K) {
  const get = Effect.tapError(RcMap.get(held, key), () => RcMap.invalidate(held, key));
  const one = yield* get;
  if (!one.hasEnded()) {
    return one;
  }
  yield* RcMap.invalidate(held, key);
  return yield* get;
});

/** Connects to ports of machines over SSH: one connection to each, with a channel in it for each port. */
export const makeSshPorts = Effect.fn("makeSshPorts")(function* () {
  const connections = yield* EnvironmentConnections;
  const turnedOff = yield* TurnedOff;
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  /** Runs ssh until the scope closes, once it has said `word`. If it ends before that, `otherwise` tells of its words. */
  const run = Effect.fnUntraced(function* <E>(
    environment: Environment.Environment,
    args: ReadonlyArray<string>,
    word: string,
    otherwise: (words: string) => Effect.Effect<E>,
    note: (line: string) => void = () => {},
  ) {
    const child = yield* spawner
      .spawn(ChildProcess.make("ssh", ["-v", ...args], { env: { SHELL: "/bin/sh" }, extendEnv: true }))
      .pipe(Effect.catchTag("PlatformError", unreachable(environment)));
    const hasSaid = yield* Deferred.make<void>();
    const ended = yield* child.stderr.pipe(
      Stream.decodeText,
      Stream.splitLines,
      Stream.tap((line) =>
        Effect.suspend(() => {
          note(line);
          return line.includes(word) ? Deferred.succeed(hasSaid, undefined) : Effect.void;
        }),
      ),
      Stream.filter((line) => !line.startsWith("debug")),
      Stream.runFold(
        () => "",
        (before, line) => `${before}${line}\n`.slice(-LAST_WORDS),
      ),
      Effect.orElseSucceed(() => ""),
      Effect.forkScoped,
    );
    yield* Effect.raceFirst(
      Deferred.await(hasSaid),
      Effect.flatMap(Fiber.join(ended), (words) => Effect.flip(otherwise(words.trim()))),
    ).pipe(
      Effect.timeoutOrElse({
        duration: PATIENCE,
        orElse: () => Effect.fail(unavailable(environment, "Unreachable", "its SSH server takes too long")),
      }),
    );
    return { child, hasEnded: () => ended.pollUnsafe() !== undefined };
  });

  /** Holds a connection for others until the scope closes. */
  const hold = (
    environment: Environment.Environment,
    { args, controlPath }: { readonly args: ReadonlyArray<string>; readonly controlPath: string },
    otherwise: (words: string) => Effect.Effect<Environment.EnvironmentUnavailable>,
    note?: (line: string) => void,
  ) =>
    run(
      environment,
      // The first value of an option counts, so these win over Pi's and the person's own: with `ControlPersist`, ssh goes
      // on in the background after it was told to end.
      ["-N", "-o", "ControlMaster=yes", "-o", "ControlPersist=no", "-o", `ControlPath=${controlPath}`, ...args],
      IS_HELD,
      otherwise,
      note,
    );

  const servers = yield* RcMap.make({
    lookup: Effect.fnUntraced(function* (environment: OverSsh) {
      const target = yield* connections.sshTarget(environment, environment.target);
      const controlPath = `${yield* makeAgentFolder(fs)}/c`;
      /** For each port that was refused, whether that is forbidden. */
      const refused = yield* Queue.unbounded<boolean>();
      const { child, hasEnded } = yield* hold(
        environment,
        { args: sshArguments(target), controlPath },
        (words) => Effect.succeed(unavailable(environment, reasonOfSsh(words), words)),
        (line) => {
          if (line.includes(WHY_REFUSED)) {
            Queue.offerUnsafe(refused, line.includes(IS_FORBIDDEN));
          }
        },
      );
      let isTurnedOff = false;
      // All that goes through it ends with it. It takes a moment to end, and nobody is to get it in that.
      yield* turnedOff.changes.pipe(
        Stream.filterEffect(() => turnedOff.has({ page: ENVIRONMENTS, row: environment.id })),
        Stream.take(1),
        Stream.runForEach(() =>
          Effect.suspend(() => {
            isTurnedOff = true;
            return child.kill();
          }),
        ),
        Effect.ignore({ log: "Warn", message: "A connection to one that was turned off did not end" }),
        Effect.forkScoped,
      );
      const held: Held = {
        // Where that connection has just ended, ssh would make one of its own, past all that was asked before.
        args: ["-o", "ProxyCommand=false", ...sshArguments({ ...target, controlPath })],
        hasEnded: () => isTurnedOff || hasEnded(),
        refusal: (port) =>
          Effect.map(Effect.timeoutOption(Queue.take(refused), LATE), (isForbidden) =>
            Option.contains(isForbidden, true)
              ? unavailable(environment, "Unreachable", "its SSH server lets nobody reach ports (AllowTcpForwarding)")
              : new PortClosed({ port }),
          ),
      };
      return held;
    }),
    idleTimeToLive: KEPT,
  });

  /** The machine looks up the name itself, also `localhost`, and tries all that it finds. */
  const connect = Effect.fn("SshPorts.connect")(function* (
    environment: Environment.Environment,
    held: Effect.Effect<Held, Environment.EnvironmentUnavailable, Scope.Scope>,
    { host, port }: HostPort,
  ) {
    const { args, refusal } = yield* held;
    const to = `${host.includes(":") ? `[${host}]` : host}:${port}`;
    const { child } = yield* run(environment, ["-W", to, ...args], IS_THROUGH, (words) =>
      words.includes(IS_REFUSED) ? refusal(port) : Effect.succeed(unavailable(environment, "Unreachable", words)),
    );
    const connection: PortConnection = {
      output: Stream.catchTag(child.stdout, "PlatformError", (error) => Stream.fail(lost(error))),
      input: Sink.mapError(child.stdin, lost),
    };
    return connection;
  });

  return {
    ofServer: (environment: OverSsh, port: number) =>
      connect(environment, alive(servers, environment), { host: "localhost", port }),
    /** To another host from there. */
    through: (environment: OverSsh, to: HostPort) =>
      Effect.catchTag(connect(environment, alive(servers, environment), to), "PortClosed", () =>
        Effect.fail(noAnswer(to)),
      ),
  };
});
