import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import * as ChildProcessUtils from "@loft/utils/ChildProcessUtils";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

/** A server that was tried does not do what it has to. */
export class ServerBroken extends Schema.TaggedError<ServerBroken>()("ServerBroken", { description: Schema.String }) {
  override get message(): string {
    return `The server ${this.description}`;
  }
}

/** Starting for the first time, it makes its database. */
const STARTS_WITHIN = Duration.minutes(2);

/** Several jobs may try one at the same time on the same host, so each has a port that nobody has now. */
const freePort = Effect.gen(function* () {
  const { address } = yield* NodeSocketServer.make({ host: "127.0.0.1", port: 0 });
  return address._tag === "UnixPathAddress" ? yield* Effect.die(new Error("It listens at no port")) : address.port;
}).pipe(Effect.scoped);

/** Starts a server, waits until it says that it is well, has it answer with its page and its documentation, and stops it. */
export const tryOut = Effect.fn("Server.tryOut")(function* (program: string, args: ReadonlyArray<string>) {
  const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const port = yield* freePort;
  const env = { LOFT_PORT: String(port) };
  const server = yield* spawner.spawn(
    ChildProcess.make(program, args, { ...ChildProcessUtils.inheritStdio, env, extendEnv: true }),
  );
  const at = `http://127.0.0.1:${port}`;
  const ended = Effect.flatMap(server.exitCode, (code) =>
    Effect.fail(new ServerBroken({ description: `ended with ${code}` })),
  );
  const isWell = http.get(`${at}/api/health`).pipe(
    Effect.retry(Schedule.spaced(Duration.millis(500))),
    Effect.timeoutOrElse({
      duration: STARTS_WITHIN,
      orElse: () => Effect.fail(new ServerBroken({ description: "does not say that it is well" })),
    }),
  );
  yield* Effect.raceFirst(isWell, ended);
  for (const path of ["/", "/docs/guide/first-steps"]) {
    yield* Effect.catchTag(http.get(`${at}${path}`), "HttpClientError", ({ message }) =>
      Effect.fail(new ServerBroken({ description: `has no page at ${path}: ${message}` })),
    );
  }
  yield* Effect.logInfo("The server is well, and has its pages");
}, Effect.scoped);
