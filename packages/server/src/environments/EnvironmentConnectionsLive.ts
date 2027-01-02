import {
  acceptHostKey,
  Connection,
  isConnectionLost,
  RemoteError,
  RemoteExecutionEnv,
  scanHostKey,
  sshConnection,
} from "@earendil-works/pi-env";
import type { RemotePlatform, SshTarget } from "@earendil-works/pi-env";
import { EnvironmentId } from "@loft/domain/Environment";
import type * as Environment from "@loft/domain/Environment";
import { ticketOf } from "@loft/domain/Computer";
import { ENVIRONMENTS } from "@loft/domain/TurnedOff";
import { makeTurns } from "@loft/utils/turns";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Stream from "effect/Stream";

import { TurnedOff } from "../equipment/TurnedOff.ts";
import { ComputerLinks } from "./ComputerLinks.ts";
import { ComputerConnection } from "./ComputerConnection.ts";
import { makeDaemons } from "./daemons.ts";
import { EnvironmentConnections, sameTarget } from "./EnvironmentConnections.ts";
import type { Opened } from "./EnvironmentConnections.ts";
import { HOST_KEY_ALIAS } from "./hostKeyAlias.ts";
import { KnownHostFiles } from "../credentials/KnownHostFiles.ts";
import { mayBeUsed } from "./mayBeUsed.ts";
import { makeMadeMachine } from "./madeMachine.ts";
import { SshIdentities } from "./SshIdentities.ts";
import { makeSshWays } from "./sshWays.ts";
import { unconnected, unreachable } from "./failures.ts";
import { beginsIn } from "./paths.ts";
import { FilesBeside } from "./FilesBeside.ts";
import { ProgramFiles } from "./ProgramFiles.ts";
import { daemonHere, daemonName, SupportPrograms } from "./SupportPrograms.ts";

const replaced = (one: Kept): Kept => ({ ...one, isReplaced: true });
const isFor =
  ({ target }: Environment.Environment) =>
  (one: Kept) =>
    one.isReplaced !== true && sameTarget(one.target, target);

const reconnects = Metric.counter("loft.environment.reconnects", {
  description: "Connections to environments that were made again after they were lost",
  incremental: true,
});

interface Kept {
  readonly target: Environment.Target;
  readonly connection: Connection;
  /** It is only for what runs over it. */
  readonly isReplaced?: boolean;
}
const NONE: ReadonlyArray<Kept> = [];

/** A program that was deleted can't start itself again, also not once there is another one in its place. */
const isDeleted = ({ connection, os }: Opened) =>
  os !== "linux"
    ? Effect.succeed(false)
    : Effect.tryPromise(() => connection.request("realpath", { path: "/proc/self/exe" })).pipe(
        Effect.as(false),
        Effect.catchTag("UnknownError", ({ cause }) =>
          Effect.succeed(cause instanceof RemoteError && cause.code === "ENOENT"),
        ),
      );

export const makeEnvironmentConnections = Effect.fn("makeEnvironmentConnections")(function* () {
  // One connection per environment, shared by every thread. It starts again by itself after it is lost. For a while after
  // the address was changed there may be two: who read the environment before that still asks for the old one, and must
  // neither get the new one nor take it from the others.
  const connections = new Map<Environment.EnvironmentId, ReadonlyArray<Kept>>();
  const close = (all: ReadonlyArray<Kept>) =>
    Effect.forEach(all, ({ connection }) => Effect.promise(() => connection.close()), {
      concurrency: "unbounded",
      discard: true,
    });
  /** Those that read beside the sandboxes of computers. */
  const besides = new Map<Environment.EnvironmentId, ComputerConnection>();
  yield* Effect.addFinalizer(() =>
    Effect.andThen(
      close([...connections.values()].flat()),
      Effect.forEach(besides.values(), (connection) => Effect.promise(() => connection.close()), { discard: true }),
    ),
  );

  const madeMachine = yield* makeMadeMachine();
  const daemons = yield* makeDaemons();
  const support = yield* SupportPrograms;
  const programs = yield* ProgramFiles;
  const run = Effect.runPromiseWith(yield* Effect.context());
  const identities = yield* SshIdentities;
  const filesOf = yield* makeSshWays();
  const links = yield* ComputerLinks;
  const hosts = yield* KnownHostFiles;
  const turnedOff = yield* TurnedOff;
  /** Those over SSH that are turned off: who read the environment before that still asks for it. */
  let off: ReadonlySet<string> = new Set();
  const isAllowed = (environment: Environment.Environment) =>
    mayBeUsed(
      environment.target._tag === "Ssh" && off.has(environment.id)
        ? { ...environment, isTurnedOff: true }
        : environment,
    );

  const sshTarget = Effect.fnUntraced(function* (environment: Environment.Environment, said: Environment.SshTarget) {
    yield* isAllowed(environment);
    const { host, user, port, identityFile, credential, follows } = said;
    const files =
      follows === undefined ? { knownHostsFile: yield* hosts.environments } : yield* filesOf(environment, said);
    const target: SshTarget = {
      host,
      ...(user === undefined ? {} : { user }),
      ...(port === undefined ? {} : { port }),
      ...(credential !== undefined
        ? yield* identities.signIn(environment, credential)
        : identityFile === undefined
          ? {}
          : { identityFile }),
      ...files,
      hostKeyAlias: `${HOST_KEY_ALIAS}${environment.id}`,
    };
    return target;
  });

  const connect = Effect.fnUntraced(function* (environment: Environment.Environment) {
    switch (environment.target._tag) {
      case "Local":
        return new Connection({
          command: [
            yield* Effect.catchTag(support.soon(daemonHere), "SetupFailed", (error) =>
              Effect.fail(unreachable(environment)(error)),
            ),
          ],
        });
      case "Ssh":
        return sshConnection({
          ...(yield* sshTarget(environment, environment.target)),
          loginShell: true,
          // Which system it has is found by connecting.
          binary: (remote: RemotePlatform) => run(support.soon(daemonName(remote))),
        }).connection;
      // It is asked where the machine is at each start, as a connection starts again by itself.
      case "Made":
        return new Connection({ transport: daemons.transport(madeMachine(environment)) });
      case "Computer":
        return new ComputerConnection({ transport: links.transport(environment) });
    }
  });

  // Two that ask at once must not get a connection each. The key of one may take long to read, which is nothing to others.
  const inTurn = yield* makeTurns<Environment.EnvironmentId>();
  const connectionTo = Effect.fnUntraced(
    function* (environment: Environment.Environment) {
      const { id, name, target } = environment;
      yield* Effect.annotateCurrentSpan("loft.environment", name);
      yield* isAllowed(environment);
      if (target._tag === "Made") {
        yield* madeMachine(environment);
      }
      if (target._tag === "Computer") {
        yield* links.check(environment);
      }
      const all = connections.get(id) ?? NONE;
      const kept = all.find(isFor(environment));
      const connection = kept?.connection ?? (yield* connect(environment));
      if (connection instanceof ComputerConnection) {
        connection.personHome = yield* links.home(id);
      }
      if (kept === undefined) {
        connections.set(id, [...all, { target, connection }]);
      }
      return connection;
    },
    (connecting, environment) => inTurn(environment.id)(connecting),
  );

  const onSsh = <A>(
    environment: Environment.Environment,
    use: (target: SshTarget) => Promise<A>,
    local: A,
  ): Effect.Effect<A, Environment.EnvironmentUnavailable> => {
    const { target } = environment;
    return target._tag !== "Ssh"
      ? Effect.succeed(local)
      : Effect.flatMap(sshTarget(environment, target), (found) =>
          Effect.tryPromise({ try: () => use(found), catch: unconnected(environment) }),
        );
  };

  /** Pi's number for the connection that each had last. */
  const sessions = new Map<Environment.EnvironmentId, number>();
  const away = new Set<Environment.EnvironmentId>();
  /** Connects if need be. Whoever waits for an environment asks over and over, so only what changes is logged. */
  const reach = Effect.fnUntraced(
    function* (environment: Environment.Environment, connection: Connection) {
      const session = yield* Effect.tryPromise({
        try: () => connection.session(),
        catch: unconnected(environment),
      });
      const before = sessions.get(environment.id);
      if (away.delete(environment.id) || before !== session) {
        sessions.set(environment.id, session);
        const { os, arch } = yield* Effect.tryPromise({
          try: () => connection.info(),
          catch: unconnected(environment),
        });
        // For SSH and keys there, which bring it once somebody uses them.
        yield* programs.ahead("loft", { system: os, arch });
        yield* Effect.logInfo(
          before === undefined ? "An environment is connected" : "An environment is connected again",
        );
        if (before !== undefined) {
          yield* Metric.update(reconnects, 1);
        }
      }
    },
    (reaching, environment) =>
      reaching.pipe(
        Effect.tapError((error) => {
          const isKnown = away.has(environment.id);
          away.add(environment.id);
          return isKnown
            ? Effect.void
            : Effect.logWarning("An environment cannot be reached", { reason: error.reason._tag, error });
        }),
        Effect.annotateLogs({ environment: environment.name, environmentId: environment.id }),
      ),
  );

  const on = <A>(
    environment: Environment.Environment,
    connection: Connection,
    use: (connection: Connection) => Promise<A>,
  ) =>
    Effect.andThen(
      reach(environment, connection),
      Effect.tryPromise({ try: () => use(connection), catch: unconnected(environment) }),
    );
  const onConnected = Effect.fnUntraced(function* <A>(
    environment: Environment.Environment,
    use: (connection: Connection) => Promise<A>,
  ) {
    const connection = yield* connectionTo(environment);
    return yield* on(environment, connection, use);
  });
  const opened = Effect.fnUntraced(function* (environment: Environment.Environment) {
    const connection = yield* connectionTo(environment);
    const { home: personHome, os } = yield* on(environment, connection, () => connection.info());
    const home =
      connection instanceof ComputerConnection
        ? yield* on(environment, connection, () => connection.ownHome())
        : personHome;
    return { connection, home, personHome, os };
  });

  const renewed = Effect.fnUntraced(function* (environment: Environment.Environment, before: Opened) {
    if (!(yield* isDeleted(before))) {
      return undefined;
    }
    yield* Effect.sync(() => {
      const all = connections.get(environment.id) ?? NONE;
      connections.set(
        environment.id,
        all.map((one) => (one.connection === before.connection ? replaced(one) : one)),
      );
    }).pipe(inTurn(environment.id));
    return yield* opened(environment);
  });

  const besideOf = (environment: Environment.Environment, personHome: string) => {
    const connection =
      besides.get(environment.id) ??
      new ComputerConnection({ transport: links.transport(environment, { beside: true }) });
    connection.personHome = personHome;
    besides.set(environment.id, connection);
    return connection;
  };

  const files = Effect.fnUntraced(function* (environment: Environment.Environment, folder?: string) {
    const { connection, home, personHome } = yield* opened(environment);
    const cwd = beginsIn(folder ?? "~", { home, personHome });
    const of = { connection, id: `loft:${environment.id}`, cwd };
    const waiting = (yield* links.besides(environment.id)).map((path) => ({ path }));
    return waiting.length === 0
      ? new RemoteExecutionEnv(of)
      : new FilesBeside({
          ...of,
          beside: besideOf(environment, personHome),
          isBeside: (path) => ticketOf(waiting, PosixPath.resolve(cwd, personHome, path)) !== undefined,
        });
  });

  const forget = Effect.fn("EnvironmentConnections.forget")(function* (id: Environment.EnvironmentId) {
    // One that is just being made has the key from before, so it is waited for.
    const all = yield* inTurn(id)(
      Effect.sync(() => {
        const kept = connections.get(id) ?? NONE;
        connections.delete(id);
        sessions.delete(id);
        away.delete(id);
        return kept;
      }),
    );
    yield* close(all);
    const beside = besides.get(id);
    besides.delete(id);
    yield* beside === undefined ? Effect.void : Effect.promise(() => beside.close());
  });
  // What runs in one goes on there, and is found again once it is on.
  yield* turnedOff.changes.pipe(
    Stream.runForEach(
      Effect.fnUntraced(function* () {
        const before = off;
        const now = (yield* turnedOff.list).flatMap(({ page, row }) =>
          page === ENVIRONMENTS ? [EnvironmentId.make(row)] : [],
        );
        off = new Set(now);
        yield* Effect.forEach(
          now.filter((id) => !before.has(id)),
          forget,
          { concurrency: "unbounded", discard: true },
        );
      }),
    ),
    Effect.forkScoped,
  );

  const isOpen: EnvironmentConnections["Service"]["isOpen"] = Effect.fn("EnvironmentConnections.isOpen")(
    (environment) =>
      Effect.suspend(() => {
        const session = sessions.get(environment.id);
        const kept = connections.get(environment.id)?.find(isFor(environment));
        return session === undefined || kept === undefined
          ? Effect.succeed(false)
          : // Asked within a session, a connection that is lost is not made again. Any answer will do.
            Effect.tryPromise(() => kept.connection.request("lstat", { path: "/" }, { session })).pipe(
              Effect.as(true),
              Effect.catchTag("UnknownError", ({ cause }) => Effect.succeed(!isConnectionLost(cause))),
            );
      }),
  );

  const status: EnvironmentConnections["Service"]["status"] = Effect.fn("EnvironmentConnections.status")(
    function* (environment) {
      const connection = yield* connectionTo(environment);
      yield* reach(environment, connection);
      const info = yield* Effect.tryPromise({
        try: (signal) => connection.info(signal),
        catch: unconnected(environment),
      });
      return { os: info.os, arch: info.arch, home: info.home };
    },
  );

  const scanHostKeyInConnections: EnvironmentConnections["Service"]["scanHostKey"] = Effect.fn(
    "EnvironmentConnections.scanHostKey",
  )((environment) => onSsh(environment, scanHostKey, { lines: [], fingerprints: [] }));

  const trustHostKey: EnvironmentConnections["Service"]["trustHostKey"] = Effect.fn(
    "EnvironmentConnections.trustHostKey",
  )(function* (environment, key) {
    const { target } = environment;
    if (target._tag !== "Ssh") {
      return;
    }
    const found = yield* sshTarget(environment, target);
    yield* hosts.add(
      Effect.tryPromise({ try: () => acceptHostKey(found, key.lines), catch: unconnected(environment) }),
    );
  });

  return EnvironmentConnections.of({
    to: connectionTo,
    opened,
    renewed,
    ask: onConnected,
    isOpen,
    files,
    sshTarget,
    forget,
    status,
    scanHostKey: scanHostKeyInConnections,
    trustHostKey,
  });
});

export const EnvironmentConnectionsLive = Layer.effect(EnvironmentConnections, makeEnvironmentConnections());
