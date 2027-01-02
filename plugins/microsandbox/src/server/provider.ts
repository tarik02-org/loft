import type { MostSize, ProviderId } from "@loft/domain/Template";
import { EnvironmentId } from "@loft/domain/Environment";
import { ProviderError, runToEnd, unavailableBy } from "@loft/plugin/server/EnvironmentProvider";
import type { EnvironmentProvider, OnPrinted, Program } from "@loft/plugin/server/EnvironmentProvider";
import { HostClosed, PortClosed, PortLost } from "@loft/plugin/server/PortConnection";
import type { HostPort, PortConnection } from "@loft/plugin/server/PortConnection";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import type { RpcClientError } from "effect/rpc/RpcClientError";

import { MachineId, StreamId } from "../ProgramRpcs.ts";
import type { MachineProblem, Received } from "../ProgramRpcs.ts";
import type { MachineClient } from "./programClient.ts";
import { AS_IT_COMES, makeWriting, reading } from "./programStreams.ts";

const failed = (error: MachineProblem | RpcClientError) =>
  error._tag === "MachineProblem"
    ? new ProviderError({ reason: error.reason === "Denied" ? "Refused" : error.reason, detail: error.detail })
    : unavailableBy(error);
/** Asked again, a registry says the same. The program says for whom it asked, which is nothing to agents. */
const notGiven = (image: string, hasLogin: boolean) =>
  new ProviderError({
    reason: "Refused",
    detail: hasLogin
      ? `The registry does not give ${image} by the login that its template has for it`
      : `The registry does not give ${image} to everybody. If it is private, choose a login for it in the template`,
  });
const lost = (cause: unknown) => new PortLost({ cause });
/** Of all but this shell and the program that microsandbox has there itself. */
const END_PROGRAMS = "kill -TERM -1; sleep 2; kill -KILL -1";
/** The connection ended before the program said how it did. */
const CUT_OFF = new ProviderError({ reason: "Unavailable", detail: "The server isn't responding" });

let last = 0;
/** Each connection has streams of its own, so any name that was not there before will do. */
const newStream = () => {
  last += 1;
  return StreamId.make(`${last}`);
};

interface Named {
  readonly id: ProviderId;
  readonly name: string;
  readonly most: MostSize;
  readonly keepsFree?: NonNullable<EnvironmentProvider["keepsFree"]>;
  readonly together?: NonNullable<EnvironmentProvider["together"]>;
}
const CAN = { suspend: true, keepsDisk: true } as const;
const COMMON = { can: CAN, gives: ["environment"] } as const;
const RESIZES = { ...CAN, resize: ["cpus", "memoryMb", "diskGb"] } as const;

/** Machines of a server whose program has called. `changed` is done once another one is there, awake or gone. */
export const providerBy = (
  named: Named,
  { client, resizes }: { readonly client: MachineClient; readonly resizes: boolean },
  changed: Effect.Effect<void>,
): EnvironmentProvider => {
  const run = Effect.fn("Microsandbox.run")(function* (id: MachineId, argv: ReadonlyArray<string>, on: OnPrinted) {
    const stream = newStream();
    const started = yield* Deferred.make<void, ProviderError>();
    const ended = yield* Deferred.make<number, ProviderError>();
    const { write, end, lost: inputLost, remember } = yield* makeWriting(client, stream);

    yield* reading(client, stream, client.run({ id, stream, argv }, AS_IT_COMES)).pipe(
      Stream.runForEach((item) =>
        Effect.suspend(() => {
          switch (item._tag) {
            case "Started":
              return Deferred.succeed(started, undefined);
            case "Stdout":
              on.stdout(item.bytes);
              return Effect.void;
            case "Stderr":
              on.stderr(item.bytes);
              return Effect.void;
            case "Ended":
              return Deferred.succeed(ended, item.code);
          }
        }),
      ),
      Effect.raceFirst(inputLost),
      Effect.catchTag(["MachineProblem", "RpcClientError"], failed),
      Effect.onExit((exit) => {
        const why = Exit.isFailure(exit) ? exit.cause : Cause.fail(CUT_OFF);
        return Effect.all([Deferred.failCause(started, why), Deferred.failCause(ended, why)]);
      }),
      Effect.forkScoped,
    );
    yield* Deferred.await(started);
    const program: Program = {
      // A broken route is reported by exited, including failures from writes already in flight.
      write: (bytes) => Effect.catchTag(write(bytes), ["MachineProblem", "RpcClientError"], remember),
      closeInput: Effect.catchTag(end, ["MachineProblem", "RpcClientError"], remember),
      exited: Deferred.await(ended),
    };
    return program;
  });

  /** Of a connection that `open` asks for with the name of a new stream. `refused` is where the other side does not answer. */
  const join = Effect.fnUntraced(function* <E>(
    open: (stream: StreamId) => Stream.Stream<Received, MachineProblem | RpcClientError>,
    refused: (problem: MachineProblem) => E,
  ) {
    const stream = newStream();
    const { write, end } = yield* makeWriting(client, stream);
    const attempt = yield* Scope.fork(yield* Effect.scope);
    const opened = yield* Effect.gen(function* () {
      const pull = yield* Stream.toPull(open(stream));
      const [, ...first] = yield* pull.pipe(
        Effect.catchTags({
          Done: () => Effect.fail(CUT_OFF),
          MachineProblem: (problem) => Effect.fail(problem.reason === "Refused" ? refused(problem) : failed(problem)),
          RpcClientError: (error) => Effect.fail(failed(error)),
        }),
      );
      return { pull, first };
    }).pipe(
      Scope.provide(attempt),
      Effect.onError(() => Scope.close(attempt, Exit.void)),
    );

    const items = Stream.concat(
      Stream.fromIterable<Received>(opened.first),
      Stream.fromPull(Effect.succeed(opened.pull)),
    );
    const connection: PortConnection = {
      output: reading(client, stream, items).pipe(
        Stream.filter((item) => item._tag === "Bytes"),
        Stream.map(({ bytes }) => bytes),
        Stream.catchTag(["MachineProblem", "RpcClientError"], (cause) => Stream.fail(lost(cause))),
      ),
      input: Sink.forEach(write).pipe(
        Sink.mapEffect(() => end),
        Sink.mapError(lost),
      ),
    };
    return connection;
  });

  const connect = Effect.fn("Microsandbox.connect")((id: MachineId, port: number) =>
    join(
      (stream) => client.connect({ id, stream, port }, AS_IT_COMES),
      () => new PortClosed({ port }),
    ),
  );
  const reach = Effect.fn("Microsandbox.reach")((id: MachineId, { host, port }: HostPort) =>
    join(
      (stream) => client.reach({ id, stream, host, port }, AS_IT_COMES),
      () => new HostClosed({ detail: `${host}:${port} does not answer` }),
    ),
  );

  const by =
    <A>(ask: (machine: { readonly id: MachineId }) => Effect.Effect<A, MachineProblem | RpcClientError>) =>
    (ref: string) =>
      ask({ id: MachineId.make(ref) }).pipe(
        Effect.catchTag(["MachineProblem", "RpcClientError"], failed),
        Effect.tap(() => changed),
      );
  return {
    ...named,
    ...COMMON,
    create: ({ label, image, access = null, cpus, memoryMb, diskGb, abandonedAfter }) => {
      const idleSeconds = Math.ceil(Duration.toSeconds(abandonedAfter));
      const size = { cpus, memoryMb, diskMb: diskGb * 1024 };
      return client.create({ id: MachineId.make(label), image, access, ...size, idleSeconds }).pipe(
        Effect.catchTag(["MachineProblem", "RpcClientError"], (error) =>
          error._tag === "MachineProblem" && error.reason === "Denied"
            ? notGiven(image, access !== null)
            : failed(error),
        ),
        Effect.andThen(changed),
        Effect.as(label),
      );
    },
    ...(resizes
      ? {
          can: RESIZES,
          resize: (ref, { cpus = null, memoryMb = null, diskGb }, may) =>
            Effect.catchTag(
              client.resize({
                id: MachineId.make(ref),
                cpus,
                memoryMb,
                diskMb: diskGb === undefined ? null : diskGb * 1024,
                onlyAsks: may === "ask",
                mayRestart: may === "restart",
              }),
              ["MachineProblem", "RpcClientError"],
              failed,
            ),
        }
      : {}),
    start: by(client.wake),
    cool: by(client.sleep),
    endPrograms: (ref) =>
      Effect.asVoid(
        runToEnd(run(MachineId.make(ref), ["bash", "-c", END_PROGRAMS], { stdout: () => {}, stderr: () => {} }), {
          timeout: Duration.minutes(1),
          late: (time) =>
            new ProviderError({ reason: "Unavailable", detail: `Its programs didn't end within ${time}` }),
        }),
      ),
    destroy: by(client.destroy),
    list: client.list().pipe(
      Effect.catchTag(["MachineProblem", "RpcClientError"], failed),
      Effect.map(({ machines }) =>
        machines.map(({ id, state, takes, toWake }) => ({
          ref: id,
          label: EnvironmentId.make(id),
          state: state === "awake" ? ("hot" as const) : ("cold" as const),
          ...(typeof takes === "number" ? { takes } : {}),
          ...(typeof toWake === "number" ? { toWake } : {}),
        })),
      ),
    ),
    measure: Effect.catchTag(client.vitals(), "RpcClientError", unavailableBy),
    open: (ref, argv, on) => run(MachineId.make(ref), argv, on),
    connect: (ref, port) => connect(MachineId.make(ref), port),
    reach: (ref, to) => reach(MachineId.make(ref), to),
  };
};

/** One that is not there now. Nothing is known of its machines. */
export const providerAway = (named: Named, why: string): EnvironmentProvider => {
  const away = Effect.fail(new ProviderError({ reason: "Unavailable", detail: why }));
  return {
    ...named,
    ...COMMON,
    away: why,
    create: () => away,
    start: () => away,
    cool: () => away,
    // The server may never come back, and its environments shall not stay for that. If it does, Loft finds a machine there
    // that it does not know, and destroys it.
    destroy: () => Effect.void,
    list: away,
    open: () => away,
    connect: () => away,
  };
};
