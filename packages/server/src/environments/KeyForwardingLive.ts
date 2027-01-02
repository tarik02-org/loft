import { sshArguments } from "@earendil-works/pi-env";
import type { ExecutionEnv, FileError, Result as FileResult } from "@earendil-works/pi-durable/env";
import type * as Environment from "@loft/domain/Environment";
import type { PortConnection } from "@loft/plugin/server/PortConnection";
import * as PosixPath from "@loft/utils/PosixPath";
import type * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as CommandLine from "effect/process/CommandLine";

import { agentIn, makeAgentFolder, runSsh } from "../credentials/SshAgent.ts";
import { BroughtProgram } from "./BroughtProgram.ts";
import { EnvironmentConnections } from "./EnvironmentConnections.ts";
import { EnvironmentPrograms } from "./EnvironmentPrograms.ts";
import { KeyForwarding } from "./KeyForwarding.ts";
import { onFiles } from "./onFiles.ts";
import type { FileContext } from "./onFiles.ts";
import { makeSocketForward } from "./NodeSocketForward.ts";
import { reasonOfSsh, unavailable, unreachable } from "./failures.ts";

const FORWARDED = "loft-agent-is-here";
/** So many bytes of a program may wait to be read here. It says far less, but whatever runs there can take its place. */
const MOST_WAITING = 16 * 1024 * 1024;
/** What is kept of what a program complains of, in characters. */
const LAST_WORDS = 2000;
const quoted = (path: string) => Result.getOrThrow(CommandLine.quote(path));

export const makeKeyForwarding = Effect.fn("makeKeyForwarding")(function* () {
  const connections = yield* EnvironmentConnections;
  const programs = yield* EnvironmentPrograms;
  const brought = yield* BroughtProgram;
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  /** A file operation for the server's own needs, where a failure means that the environment cannot be worked with. */
  const prepare = <A>(
    environment: Environment.Environment,
    use: (env: ExecutionEnv, context: FileContext) => Promise<FileResult<A, FileError>>,
  ) =>
    Effect.flatMap(connections.files(environment), (env) =>
      Effect.catchTag(
        onFiles((context) => use(env, context)),
        "FileFailed",
        (error) => Effect.fail(unreachable(environment)(error)),
      ),
    );

  /** A socket that was left there would keep a new one from being made. */
  const clear = (environment: Environment.Environment, socket: string) =>
    prepare(environment, (env, context) => env.remove(socket, { force: true }, context));

  /**
   * Holds an SSH connection that forwards the environment's socket to the server's, until it ends. Pi's own connection
   * cannot be asked for that: it is made with all forwarding turned off, and has no way to add one later.
   */
  const forward = Effect.fnUntraced(function* (
    environment: Environment.Environment,
    target: Environment.SshTarget,
    { socket, local, ready }: { socket: string; local: string; ready: Deferred.Deferred<void> },
  ) {
    yield* clear(environment, socket);
    const found = yield* connections.sshTarget(environment, target);
    const forwarding = [
      // The first value counts, so this one wins over Pi's. Forwards of the person's own configuration come with it; one
      // of them that fails must not be taken for ours, so the environment is asked for the socket instead.
      "-o",
      "ClearAllForwardings=no",
      "-R",
      `${socket}:${local}`,
    ];
    const said = yield* runSsh(
      [...forwarding, ...sshArguments(found), `test -S ${quoted(socket)} && echo ${FORWARDED} && exec cat`],
      (line) => (line.includes(FORWARDED) ? Effect.asVoid(Deferred.succeed(ready, undefined)) : Effect.void),
    ).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));
    const words = said.trim();
    return yield* unavailable(
      environment,
      reasonOfSsh(words),
      `its SSH server did not forward the socket for the keys${words === "" ? "" : `: ${words}`}`,
    );
  });

  /**
   * The same where there is no SSH server: the program `loft` is one, which speaks over the pipes of the daemon. So
   * whatever comes over it is for the command that it was started for, and for no other.
   */
  const forwardByProgram = Effect.fnUntraced(function* (
    environment: Environment.Environment,
    { socket, local, ready }: { socket: string; local: string; ready: Deferred.Deferred<void> },
  ) {
    const program = yield* brought.in(environment, Effect.void);
    yield* clear(environment, socket);
    let said = "";
    const decoder = new TextDecoder();
    const connect = Effect.gen(function* () {
      const printed = yield* Queue.unbounded<Uint8Array, Cause.Done>();
      let waiting = 0;
      const server = yield* programs.open(
        environment,
        { argv: [program, "ssh", "serve"] },
        {
          stdout: (bytes) => {
            waiting += bytes.length;
            if (waiting > MOST_WAITING) {
              Queue.endUnsafe(printed);
            } else {
              Queue.offerUnsafe(printed, bytes);
            }
          },
          stderr: (bytes) => {
            said = (said + decoder.decode(bytes, { stream: true })).slice(-LAST_WORDS);
          },
        },
        { isTalking: true },
      );
      yield* Effect.forkScoped(Effect.ensuring(Effect.exit(server.exited), Queue.end(printed)));
      const connection: PortConnection = {
        output: Stream.map(Stream.fromQueue(printed), (bytes) => {
          waiting -= bytes.length;
          return bytes;
        }),
        input: Sink.forEach(server.write),
      };
      return connection;
    });
    const refused = (why: string) =>
      unavailable(
        environment,
        "Unreachable",
        `the socket for the keys could not be made there: ${said.trim() === "" ? why : said.trim()}`,
      );
    const { ended } = yield* makeSocketForward(connect, { socket, local }).pipe(
      Effect.catchTag("NotForwarded", ({ message }) => Effect.fail(refused(message))),
    );
    yield* Deferred.succeed(ready, undefined);
    yield* ended;
    return yield* refused("the connection was lost");
  }, Effect.scoped);

  const makeSocket: KeyForwarding["Service"]["makeSocket"] = Effect.fn("KeyForwarding.makeSocket")(
    function* (environment) {
      const { os } = yield* connections.ask(environment, (connection) => connection.info());
      if (os === "windows") {
        return yield* unavailable(environment, "Unreachable", "commands on Windows cannot be given keys");
      }
      return `${yield* prepare(environment, (env, context) => env.createTempDir("loft-", context))}/agent.sock`;
    },
  );

  const write: KeyForwarding["Service"]["write"] = Effect.fn("KeyForwarding.write")((environment, path, text) =>
    prepare(environment, (env, context) => env.writeFile(path, text, context)),
  );

  const offer: KeyForwarding["Service"]["offer"] = Effect.fn("KeyForwarding.offer")(function* (
    environment,
    { socket, serve: serveAt },
  ) {
    const { target } = environment;
    const serve = (path: string) => Effect.catchTag(serveAt(path), "AgentNotServed", unreachable(environment));
    if (target._tag === "Computer") {
      return yield* unavailable(environment, "Unreachable", "commands there cannot be given keys yet");
    }
    if (target._tag === "Local") {
      yield* clear(environment, socket);
      return yield* serve(socket);
    }
    const { socket: local } = agentIn(yield* makeAgentFolder(fs));
    yield* serve(local);
    const ready = yield* Deferred.make<void>();
    const at = { socket, local, ready };
    const holding = yield* (
      target._tag === "Made" ? forwardByProgram(environment, at) : forward(environment, target, at)
    ).pipe(
      // The first failure is the caller's to hear of; later ones are lost connections.
      Effect.retry({ while: () => Deferred.isDone(ready), schedule: Schedule.spaced(Duration.seconds(5)) }),
      Effect.forkScoped,
    );
    return yield* Effect.raceFirst(Deferred.await(ready), Fiber.join(holding));
  });

  const removeSocket: KeyForwarding["Service"]["removeSocket"] = Effect.fn("KeyForwarding.removeSocket")(
    (environment, socket) =>
      prepare(environment, (env, context) =>
        env.remove(PosixPath.parent(socket), { recursive: true, force: true }, context),
      ),
  );

  return KeyForwarding.of({ makeSocket, write, offer, removeSocket });
});

export const KeyForwardingLive = Layer.effect(KeyForwarding, makeKeyForwarding());
