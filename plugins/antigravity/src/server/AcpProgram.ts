import { client, ndJsonStream, PROTOCOL_VERSION, RequestError } from "@agentclientprotocol/sdk";
import type { EnvironmentUnavailable } from "@loft/domain/Environment";
import { Environments } from "@loft/plugin/server/Environments";
import type { HarnessPlace } from "@loft/plugin/server/Harnesses";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import { isOwn, updateIn } from "./updates.ts";
import type { Update } from "./updates.ts";

/** Why nobody can work with an account now, for a person. */
export class Unreached extends Schema.TaggedError<Unreached>()("Unreached", { reason: Schema.String }) {
  override get message(): string {
    return this.reason;
  }
}
export const away = ({ message }: Pick<EnvironmentUnavailable, "message">): Unreached =>
  new Unreached({ reason: message });

/** It refused something, or was gone before it had answered. */
export class AcpFailed extends Schema.TaggedError<AcpFailed>()("AcpFailed", {
  operation: Schema.String,
  code: Schema.optionalKey(Schema.Finite),
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `${this.operation}: ${this.cause instanceof Error ? this.cause.message : "it is gone"}`;
  }
}
/** There is no such conversation. */
const NOT_FOUND = -32_002;
const SIGN_IN = -32_000;
export const isGone = ({ code }: AcpFailed): boolean => code === NOT_FOUND;
export const isSignedOut = ({ code }: AcpFailed): boolean => code === SIGN_IN;

/** The program as it runs on its host, until the scope closes. */
export interface AcpProgram {
  readonly ask: (method: string, params: Readonly<Record<string, unknown>>) => Effect.Effect<unknown, AcpFailed>;
  readonly tell: (method: string, params: Readonly<Record<string, unknown>>) => Effect.Effect<void>;
  /** Answers once it has ended, with the last that it said of its troubles. */
  readonly ended: Effect.Effect<string>;
}

interface StartOptions {
  readonly argv: ReadonlyArray<string>;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly on: (update: Update) => void;
}

const Permission = Schema.Struct({
  toolCall: Schema.Struct({ name: Schema.optionalKey(Schema.String) }),
  options: Schema.Array(Schema.Struct({ optionId: Schema.String, kind: Schema.String })),
});
const decodePermission = Schema.decodeUnknownOption(Permission);
/** Loft's tools have rules of their own, and those that it still has itself are not for an agent of Loft. */
const allowed = (params: unknown) => {
  const { toolCall, options } = Option.getOrElse(decodePermission(params), () => ({ toolCall: {}, options: [] }));
  const kind = "name" in toolCall && isOwn(toolCall.name) ? "allow_once" : "reject_once";
  const option = options.find((one) => one.kind === kind);
  return option === undefined
    ? { outcome: { outcome: "cancelled" as const } }
    : { outcome: { outcome: "selected" as const, optionId: option.optionId } };
};
const asIs = (params: unknown): unknown => params;

/** Starts a program that speaks ACP over its pipes. */
export const startAcp = Effect.fn("startAcp")(function* (
  { environment }: Pick<HarnessPlace, "environment">,
  { argv, cwd, env, on }: StartOptions,
): Effect.fn.Return<AcpProgram, Unreached, Environments | Scope.Scope> {
  const { open } = yield* Environments;
  const run = Effect.runPromiseWith(yield* Effect.context());
  let input: ReadableStreamDefaultController<Uint8Array> | undefined;
  const readable = new ReadableStream<Uint8Array>({
    start: (controller) => {
      input = controller;
    },
    // The connection is closed before the program is, which may still say something: a closed stream would throw at that.
    cancel: () => {
      input = undefined;
    },
  });
  let troubles = "";
  const decoder = new TextDecoder();
  const program = yield* open(
    environment,
    { argv, cwd, env },
    {
      stdout: (bytes) => {
        input?.enqueue(bytes);
      },
      stderr: (bytes) => {
        troubles = `${troubles}${decoder.decode(bytes, { stream: true })}`.slice(-1000);
      },
    },
  ).pipe(Effect.mapError(away));
  const connection = client({ name: "loft" })
    .onRequest("session/request_permission", asIs, ({ params }) => allowed(params))
    .onNotification("session/update", asIs, ({ params }) => {
      const update = updateIn(params);
      if (update !== undefined) {
        on(update);
      }
    })
    .connect(ndJsonStream(new WritableStream<Uint8Array>({ write: (bytes) => run(program.write(bytes)) }), readable));
  const gone = yield* Deferred.make<string>();
  yield* program.exited.pipe(
    Effect.andThen(
      Effect.sync(() => {
        input?.close();
        input = undefined;
        Deferred.doneUnsafe(gone, Effect.succeed(troubles.trim()));
      }),
    ),
    Effect.forkScoped,
  );
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      connection.close();
    }),
  );

  const ask: AcpProgram["ask"] = (operation, params) =>
    Effect.raceFirst(
      Effect.tryPromise({
        try: () => connection.agent.request(operation, params),
        catch: (cause) =>
          new AcpFailed({ operation, cause, ...(cause instanceof RequestError ? { code: cause.code } : {}) }),
      }),
      Effect.flatMap(Deferred.await(gone), (said) =>
        Effect.fail(new AcpFailed({ operation, cause: new Error(said === "" ? "Antigravity has ended." : said) })),
      ),
    );
  yield* ask("initialize", {
    protocolVersion: PROTOCOL_VERSION,
    // Neither files nor terminals of Loft's: agents have its tools.
    clientCapabilities: {},
    clientInfo: { name: "loft", version: "1" },
  }).pipe(
    Effect.timeoutOrElse({
      duration: "30 seconds",
      orElse: () => Effect.fail(new AcpFailed({ operation: "initialize", cause: new Error("It gives no answer") })),
    }),
    Effect.mapError(({ message }) => new Unreached({ reason: `Antigravity does not start there: ${message}` })),
  );
  return {
    ask,
    tell: (method, params) => Effect.ignore(Effect.tryPromise(() => connection.agent.notify(method, params))),
    ended: Deferred.await(gone),
  };
});
