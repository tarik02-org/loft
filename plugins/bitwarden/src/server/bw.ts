import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { problem } from "./problem.ts";

/** Where the program is, and the folder that it keeps the vault in, encrypted as the server has it. */
interface Place {
  readonly program: string;
  readonly folder: string;
}

const STARTS_WITHIN = Duration.seconds(30);
const ANSWERS_WITHIN = Duration.seconds(60);

const Said = Schema.Struct({
  success: Schema.Boolean,
  message: Schema.optionalKey(Schema.NullOr(Schema.String)),
  data: Schema.optionalKey(Schema.Unknown),
});
const decodeSaid = Schema.decodeUnknownEffect(Schema.fromJsonString(Said));

/** Reads what was answered. `Effect.succeed` where that does not matter. */
type Reads<A> = (answer: unknown) => Effect.Effect<A, Schema.SchemaError>;

const optionsFor = ({ folder }: Place, env: Readonly<Record<string, string | Redacted.Redacted>>) => ({
  env: { BITWARDENCLI_APPDATA_DIR: folder, BW_NOINTERACTION: "true", ...env },
  // With what this server was started with: a proxy, or the certificate of a server at home.
  extendEnv: true,
});

/** Runs one command, and says what it says if it fails. */
export const command = Effect.fnUntraced(
  function* (
    place: Place,
    args: ReadonlyArray<string>,
    env: Readonly<Record<string, string | Redacted.Redacted>> = {},
  ) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const process = yield* spawner.spawn(ChildProcess.make(place.program, args, optionsFor(place, env)));
    const [said, code] = yield* Effect.all([Stream.mkString(Stream.decodeText(process.all)), process.exitCode], {
      concurrency: 2,
    });
    if (code !== 0) {
      const last = said.trim().split("\n").at(-1) ?? "";
      return yield* problem(last === "" ? `Bitwarden's program ended with ${code}` : last);
    }
    return undefined;
  },
  Effect.scoped,
  Effect.timeoutOrElse({ duration: ANSWERS_WITHIN, orElse: () => Effect.fail(problem("Bitwarden did not answer")) }),
  Effect.catchTag("PlatformError", ({ message }) => Effect.fail(problem(message))),
  Effect.provide(NodeServices.layer),
);

/** The program as it answers requests, through a socket in a folder that only this server's user can open. */
export const serve = Effect.fnUntraced(
  function* (place: Place, session: Redacted.Redacted | undefined) {
    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const socket = `${yield* fs.makeTempDirectoryScoped({ prefix: "loft-bw-" })}/s`;
    const env = session === undefined ? {} : { BW_SESSION: session };
    yield* spawner.spawn(
      ChildProcess.make(place.program, ["serve", "--hostname", `unix://${socket}`], {
        ...optionsFor(place, env),
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      }),
    );
    const http = yield* Effect.map(
      Layer.build(NodeHttpClient.layerUndiciOptions({ connect: { socketPath: socket } })),
      (context) => HttpClient.HttpClient.pipe(Effect.provide(context)),
    ).pipe(Effect.flatten);

    const ask = Effect.fnUntraced(
      function* <A>(read: Reads<A>, method: "GET" | "POST" | "PUT", path: string, body?: Schema.Json) {
        // It answers only who calls it by this name.
        const request = HttpClientRequest.make(method)(`http://localhost:8087${path}`);
        const response = yield* http.execute(
          body === undefined ? request : HttpClientRequest.bodyJsonUnsafe(request, body),
        );
        const { success, message = null, data } = yield* decodeSaid(yield* response.text);
        if (!success) {
          return yield* problem(message ?? "Bitwarden did not do it");
        }
        return yield* read(data);
      },
      Effect.timeoutOrElse({
        duration: ANSWERS_WITHIN,
        orElse: () => Effect.fail(problem("Bitwarden did not answer")),
      }),
      Effect.catchTags({
        HttpClientError: () => Effect.fail(problem("Bitwarden's program does not answer")),
        SchemaError: () => Effect.fail(problem("Bitwarden answered something that Loft does not know")),
      }),
    );
    yield* ask(Effect.succeed, "GET", "/status").pipe(
      Effect.retry(Schedule.spaced(Duration.millis(100))),
      Effect.timeoutOrElse({
        duration: STARTS_WITHIN,
        orElse: () => Effect.fail(problem("Bitwarden's program did not start")),
      }),
    );
    return { ask };
  },
  Effect.catchTag("PlatformError", ({ message }) => Effect.fail(problem(message))),
);
export type Served = Effect.Success<ReturnType<typeof serve>>;
