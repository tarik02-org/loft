/* oxlint-disable effecttsgo/unstable-api-usage -- Effect Cluster */
import type { Transport, TransportEvents } from "@earendil-works/pi-env";
import { Computer, Invitation, WaitingComputer } from "@loft/domain/Computer";
import type { Environment } from "@loft/domain/Environment";
import { EnvironmentId, EnvironmentUnavailable } from "@loft/domain/Environment";
import { Vitals } from "@loft/domain/Vitals";
import { HostClosed, PortClosed, PortLost } from "@loft/plugin/server/PortConnection";
import type { PortConnection, HostPort } from "@loft/plugin/server/PortConnection";
import {
  makeRelaySessions,
  makeRelayQueue,
  relayFrameBytes,
  remote,
  required,
  runnerFailures,
  type RunnerFailure,
} from "@loft/plugin/server/Programs";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Entity from "effect/cluster/Entity";
import * as Cluster from "@loft/plugin/server/Cluster";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Predicate from "effect/Predicate";
import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Sink from "effect/Sink";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";

import { ComputerLinks } from "./ComputerLinks.ts";
import type { ComputerCall } from "./ComputerLinks.ts";
import { MachineClosed, MachineCut, unavailable } from "./failures.ts";
import { relayMailbox, makeRelayWriter, writeToLink } from "./linkMailbox.ts";
import { RunningWord } from "./linkWords.ts";
import type { OpenComputers } from "./openComputers.ts";

type Named = Pick<Environment, "id" | "name">;
const Named = Schema.Struct({ id: EnvironmentId, name: Schema.String });

const idFields = { id: EnvironmentId };
const keyFields = { key: Schema.String };
const sessionFields = { session: Schema.String };
const TextFrame = Schema.Struct({ text: Schema.String }).pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transform((value) => value.text),
    encode: SchemaGetter.transform((text) => ({ text })),
  }),
);
const Frame = Schema.Union([TextFrame, Schema.Uint8Array]);

type Frame = string | Uint8Array;
type Batch = readonly [Frame, ...Frame[]] | null;

const sequenceFields = { ...sessionFields, sequence: Schema.Int };
const portFields = { ...sessionFields, environment: Named, port: Schema.Int };

// The computer's identity isn't known until it answers a challenge. Invitations, waiting computers
// and live links therefore move together. No session survives a change of owner.
const Links = Entity.make("LoftComputerLinks", [
  Rpc.make("list", { success: Schema.Array(Computer) }),
  Rpc.make("waiting", { success: Schema.Array(WaitingComputer) }),
  Rpc.make("allowed", { payload: { ...keyFields, ...idFields } }),
  Rpc.make("deny", { payload: keyFields }),
  Rpc.make("check", { payload: { environment: Named, evenIfPaused: Schema.Boolean }, error: EnvironmentUnavailable }),
  Rpc.make("say", { payload: { ...idFields, word: Schema.Literals(["pause", "resume", "stop", "newKey"]) } }),
  Rpc.make("giveBack", { payload: { ...idFields, path: Schema.String } }),
  Rpc.make("besides", { payload: idFields, success: Schema.Array(Schema.String) }),
  Rpc.make("home", { payload: idFields, success: Schema.UndefinedOr(Schema.String) }),
  Rpc.make("dismiss"),
  Rpc.make("invite", { success: Schema.Struct({ word: Schema.String, until: Schema.Finite }) }),
  Rpc.make("uninvite"),
  Rpc.make("invitation", { success: Invitation }),
  Rpc.make("present", { success: Schema.Array(EnvironmentId) }),
  Rpc.make("tellRunning", { payload: { ...idFields, commands: RunningWord.fields.commands } }),
  Rpc.make("whyNoWay", { payload: idFields, success: Schema.UndefinedOr(Schema.String) }),
  Rpc.make("measure", { payload: idFields, success: Schema.UndefinedOr(Vitals) }),
  Rpc.make("traceless", {
    payload: Named,
    success: Schema.UndefinedOr(Schema.Array(Schema.String)),
    error: EnvironmentUnavailable,
  }),
  Rpc.make("serve", {
    payload: { ...sessionFields, origin: Schema.String, pin: Schema.NullOr(Schema.String), address: Schema.String },
    error: PortLost,
  }),
  Rpc.make("open", {
    payload: { ...sessionFields, environment: Named, token: Schema.String, beside: Schema.Boolean },
    error: Schema.Union([EnvironmentUnavailable, PortLost]),
  }),
  Rpc.make("connect", {
    payload: portFields,
    error: Schema.Union([EnvironmentUnavailable, PortClosed, PortLost]),
  }),
  Rpc.make("reach", {
    payload: { ...portFields, host: Schema.String },
    error: Schema.Union([EnvironmentUnavailable, HostClosed, PortLost]),
  }),
  Rpc.make("readFrames", {
    payload: sequenceFields,
    success: Schema.NullOr(Schema.Array(Frame)),
    error: PortLost,
  }),
  Rpc.make("writeFrames", {
    payload: { ...sequenceFields, frames: Schema.NullOr(Schema.NonEmptyArray(Frame)) },
    error: PortLost,
  }),
  Rpc.make("closeFrames", { payload: sessionFields }),
]);

const socketFailure = (cause: Cause.Done | RunnerFailure | PortLost) =>
  Effect.fail(new Socket.SocketError({ reason: new Socket.SocketReadError({ cause }) }));

const lost = (cause: RunnerFailure) => Effect.fail(new PortLost({ cause }));

const broken = (environment: Named, cause: RunnerFailure | PortLost | Cause.Done | HostClosed | PortClosed) =>
  unavailable(environment, "Unreachable", "the connection to Loft Link was lost", cause);

const ask = <A>(
  environment: Named,
  operation: string,
  call: Effect.Effect<A, EnvironmentUnavailable | RunnerFailure>,
) => remote(operation, call).pipe(Effect.catchTag(runnerFailures, (cause) => Effect.fail(broken(environment, cause))));

export const routeComputers = Effect.fn("routeComputers")(function* (
  local: ComputerLinks["Service"],
  open: Pick<OpenComputers, "open">,
) {
  const cluster = yield* Cluster.runner;
  if (!cluster) {
    return local;
  }

  const random = yield* SecureRandom.SecureRandom;
  const handlers = Effect.gen(function* () {
    yield* Effect.addFinalizer(() => local.uninvite);
    const sessions = yield* makeRelaySessions<string, Frame, Batch, PortLost>(new PortLost({}), {
      output: relayFrameBytes,
      input: (frames) => (frames === null ? 0 : frames.reduce((bytes, frame) => bytes + relayFrameBytes(frame), 0)),
    });

    const forward = <E>(session: string, connect: Effect.Effect<PortConnection, E, Scope.Scope>) =>
      sessions.start(
        session,
        Effect.gen(function* () {
          const connection = yield* connect;
          const incoming = yield* makeRelayQueue<Uint8Array>(16);
          const flushed = yield* Deferred.make<void, PortLost>();
          yield* Stream.fromPull(Effect.succeed(incoming.pull)).pipe(
            Stream.run(connection.input),
            Effect.tap(() => Deferred.succeed(flushed, undefined)),
            Effect.tapError((cause) => Deferred.fail(flushed, cause)),
            Effect.ensuring(incoming.shutdown),
            Effect.forkScoped,
          );

          const send = Effect.fnUntraced(function* (frames: Batch) {
            if (frames === null) {
              // EOF acknowledges the flush through the port's credit window, not just queue admission.
              yield* incoming.end;
              return yield* Deferred.await(flushed);
            }
            for (const frame of frames) {
              if (!Predicate.isUint8Array(frame) || !(yield* incoming.offer(frame))) {
                return yield* new PortLost({});
              }
            }
          });

          const failed = Effect.andThen(Deferred.await(flushed), Effect.never);
          return { output: Stream.interruptWhen(connection.output, failed), send };
        }),
      );

    return Links.of({
      list: () => local.list,
      waiting: () => local.waiting,
      allowed: ({ payload }) => local.allowed(payload.key, payload.id),
      deny: ({ payload }) => local.deny(payload.key),
      check: ({ payload }) => local.check(payload.environment, payload),
      say: ({ payload }) => local.say(payload.id, payload.word),
      giveBack: ({ payload }) => local.giveBack(payload.id, payload.path),
      besides: ({ payload }) => local.besides(payload.id),
      home: ({ payload }) => local.home(payload.id),
      dismiss: () => local.dismiss,
      invite: () => local.invite,
      uninvite: () => local.uninvite,
      invitation: () => local.invitation,
      present: () => local.present,
      tellRunning: ({ payload }) => local.tellRunning(payload.id, payload.commands),
      whyNoWay: ({ payload }) => local.whyNoWay(payload.id),
      measure: ({ payload }) => local.measure(payload.id),
      traceless: ({ payload }) => local.traceless(payload),
      closeFrames: ({ payload }) => sessions.close(payload.session),
      readFrames: ({ payload }) => sessions.read(payload.session, payload.sequence),
      writeFrames: ({ payload }) => sessions.write(payload.session, payload.sequence, payload.frames),
      serve: ({ payload: { session, ...call } }) =>
        sessions.start(
          session,
          Effect.gen(function* () {
            const incoming = yield* makeRelayQueue<Frame>(16);
            const outgoing = yield* makeRelayWriter();
            const socket = Socket.make({
              reader: Effect.succeed({
                pull: Effect.catchTag(incoming.pull, "Done", socketFailure),
                upgrade: Socket.SocketUpgradeError.unsupported,
              }),
              writer: Effect.succeed(outgoing.writer),
            });

            const output = Stream.interruptWhen(outgoing.output, Effect.scoped(local.serve({ ...call, socket })));
            const send = Effect.fnUntraced(function* (frames: Batch) {
              if (frames === null) {
                return yield* new PortLost({});
              }
              for (const frame of frames) {
                if (!(yield* incoming.offer(frame))) {
                  return yield* new PortLost({});
                }
              }
            });
            return {
              send,
              output: Stream.catchTag(output, "SocketError", (cause) => Stream.fail(new PortLost({ cause }))),
            };
          }),
        ),
      open: ({ payload: { session, environment, token, beside } }) =>
        sessions.start(
          session,
          Effect.gen(function* () {
            const outgoing = yield* relayMailbox<Frame, EnvironmentUnavailable>(
              unavailable(environment, "Unreachable", "Loft could not read from the computer fast enough"),
            );

            const transport = yield* Effect.acquireRelease(
              open.open(
                environment,
                token,
                {
                  data: outgoing.offer,
                  log: () => {},
                  end: (reason) => {
                    outgoing.offer(String(reason));
                  },
                },
                { beside },
              ),
              (current) => Effect.promise(() => Promise.resolve(current.close())),
              { interruptible: true },
            );

            const send = Effect.fnUntraced(function* (frames: Batch) {
              if (frames === null) {
                return yield* new PortLost({});
              }
              for (const frame of frames) {
                if (!Predicate.isUint8Array(frame)) {
                  return yield* new PortLost({});
                }
                transport.write(frame);
              }
            });

            const frames = Stream.fromPull(Effect.succeed(outgoing.takeAll)).pipe(
              Stream.takeUntil(Predicate.isString),
              Stream.interruptWhen(outgoing.overflow),
            );
            return {
              send,
              output: Stream.catchTag(frames, "EnvironmentUnavailable", (cause) =>
                Stream.fail(new PortLost({ cause })),
              ),
            };
          }),
        ),
      connect: ({ payload }) => forward(payload.session, local.connect(payload.environment, payload.port)),
      reach: ({ payload }) => forward(payload.session, local.reach(payload.environment, payload)),
    });
  });

  yield* cluster.register(Links, handlers);
  const client = (yield* cluster.client(Links))("computers");
  const lifetime = yield* Effect.scope;
  const run = Effect.runPromiseWith(yield* Effect.context());

  const channel = Effect.fnUntraced(function* () {
    const session = yield* random.uuidV4();
    const close = remote("computer.closeFrames", client.closeFrames({ session }), "3 seconds").pipe(
      Effect.catchTag(runnerFailures, () => Effect.void),
    );
    yield* Effect.addFinalizer(() => close);

    const writer = yield* Semaphore.make(1);
    const reader = yield* Semaphore.make(1);
    let input = 0;
    let output = 0;

    const send = Effect.fnUntraced(
      function* (frames: Batch) {
        if (input < 0) {
          return yield* new PortLost({});
        }
        const sequence = input;
        input = -1;
        yield* remote("computer.writeFrames", client.writeFrames({ session, sequence, frames })).pipe(
          Effect.catchTag(runnerFailures, lost),
        );
        if (frames !== null) {
          input = sequence + 1;
        }
      },
      Semaphore.withPermits(writer, 1),
    );

    const read = (sequence: number) =>
      remote("computer.readFrames", client.readFrames({ session, sequence })).pipe(
        Effect.catchTag(runnerFailures, lost),
      );
    const pull = Effect.gen(function* () {
      for (;;) {
        const frames = yield* read(output);
        output++;
        if (frames === null) {
          return yield* Effect.fail(Cause.Done());
        }
        if (Arr.isReadonlyArrayNonEmpty(frames)) {
          return frames;
        }
      }
    }).pipe(Semaphore.withPermits(reader, 1));

    return { session, send, pull, close, keepAlive: Effect.delay(read(-1), "10 seconds").pipe(Effect.forever) };
  });

  const connect = Effect.fnUntraced(function* <E extends HostClosed | PortClosed>(
    environment: Named,
    call: (session: string) => Effect.Effect<void, EnvironmentUnavailable | PortLost | RunnerFailure | E>,
  ) {
    const { session, send, pull, close, keepAlive } = yield* channel();
    yield* call(session).pipe(
      Effect.catchTag([...runnerFailures, "PortLost"], (cause) => Effect.fail(broken(environment, cause))),
    );

    // The port can remain open without a pending read, even after output EOF.
    const failed = yield* Deferred.make<never, PortLost>();
    const stop = Effect.andThen(Deferred.fail(failed, new PortLost({})), close);
    yield* Effect.forkScoped(keepAlive.pipe(Effect.tapError(() => stop)));
    const upload = (frames: Batch) => send(frames).pipe(Effect.onError(() => stop));
    const connection: PortConnection = {
      output: Stream.fromPull(Effect.succeed(pull)).pipe(
        Stream.filter(Predicate.isUint8Array),
        Stream.interruptWhen(Deferred.await(failed)),
        Stream.tapError(() => close),
      ),
      input: Sink.forEachArray<Uint8Array, void, PortLost, never>(upload).pipe(Sink.mapEffect(() => upload(null))),
    };

    return connection;
  });

  const daemon = Effect.fnUntraced(function* (
    environment: Named,
    token: string,
    beside: boolean,
    events: TransportEvents,
  ) {
    const scope = yield* Scope.fork(lifetime);

    return yield* Effect.gen(function* () {
      const { session, send, pull } = yield* channel();
      const writes = yield* relayMailbox<Uint8Array, EnvironmentUnavailable>(
        unavailable(environment, "Unreachable", "Loft could not write to the computer fast enough"),
      );
      const why = (cause: RunnerFailure | Cause.Done | PortLost | EnvironmentUnavailable) =>
        cause._tag === "EnvironmentUnavailable" ? cause : broken(environment, cause);

      yield* remote("computer.open", client.open({ session, environment, token, beside })).pipe(
        Effect.catchTag([...runnerFailures, "EnvironmentUnavailable", "PortLost"], (cause) =>
          Effect.fail(new MachineClosed(why(cause))),
        ),
      );

      const reading = Effect.gen(function* () {
        for (;;) {
          for (const frame of yield* pull) {
            if (Predicate.isString(frame)) {
              return frame;
            }
            events.data(frame);
          }
        }
      });

      const writing = writes.pull.pipe(Effect.flatMap(send), Effect.forever);

      let closing = false;
      const worker = yield* Effect.raceAllFirst([writes.overflow, reading, writing]).pipe(
        Effect.catchTag(["Done", "PortLost", "EnvironmentUnavailable"], (cause) =>
          Effect.succeed(new MachineCut(why(cause))),
        ),
        // A runner can interrupt its stream without sending a final frame. Pi still needs an end.
        Effect.onExit((exit) =>
          Effect.sync(() => {
            if (!closing) {
              events.end(
                Exit.isSuccess(exit)
                  ? exit.value
                  : new MachineCut(broken(environment, new PortLost({ cause: exit.cause }))),
              );
            }
          }),
        ),
        Effect.ensuring(Scope.close(scope, Exit.void)),
        Effect.forkIn(lifetime, { startImmediately: true }),
      );

      const transport: Transport = {
        write: writes.offer,
        close: () => {
          closing = true;
          return run(Fiber.interrupt(worker));
        },
      };

      return transport;
    }).pipe(
      Scope.provide(scope),
      Effect.onError(() => Scope.close(scope, Exit.void)),
    );
  });

  const arrival = local.arrival;
  const list = required("computer.list", client.list());
  const waiting = required("computer.waiting", client.waiting());
  const allowed = Effect.fn("ComputerLinks.allowed")((key: string, id: EnvironmentId) =>
    required("computer.allowed", client.allowed({ key, id })),
  );
  const deny = Effect.fn("ComputerLinks.deny")((key: string) => required("computer.deny", client.deny({ key })));

  const check: ComputerLinks["Service"]["check"] = Effect.fnUntraced(function* (environment, options) {
    return yield* ask(
      environment,
      "computer.check",
      client.check({ environment, evenIfPaused: options?.evenIfPaused === true }),
    );
  });

  const say = Effect.fn("ComputerLinks.say")((id: EnvironmentId, word: "pause" | "resume" | "stop" | "newKey") =>
    required("computer.say", client.say({ id, word })),
  );

  const giveBack = Effect.fn("ComputerLinks.giveBack")((id: EnvironmentId, path: string) =>
    required("computer.giveBack", client.giveBack({ id, path })),
  );

  const besides = Effect.fn("ComputerLinks.besides")((id: EnvironmentId) =>
    required("computer.besides", client.besides({ id })),
  );

  const home = Effect.fn("ComputerLinks.home")((id: EnvironmentId) => required("computer.home", client.home({ id })));

  const dismiss = required("computer.dismiss", client.dismiss());

  const invite = required("computer.invite", client.invite());

  const uninvite = required("computer.uninvite", client.uninvite());

  const invitation = required("computer.invitation", client.invitation());

  const present = required("computer.present", client.present());

  const tellRunning = Effect.fn("ComputerLinks.tellRunning")((id: EnvironmentId, commands: RunningWord["commands"]) =>
    required("computer.tellRunning", client.tellRunning({ id, commands })),
  );

  const whyNoWay = Effect.fn("ComputerLinks.whyNoWay")((id: EnvironmentId) =>
    required("computer.whyNoWay", client.whyNoWay({ id })),
  );

  const measure = Effect.fn("ComputerLinks.measure")((id: EnvironmentId) =>
    required("computer.measure", client.measure({ id })),
  );

  const traceless = Effect.fn("ComputerLinks.traceless")((environment: Pick<Environment, "id" | "name">) =>
    ask(environment, "computer.traceless", client.traceless(environment)),
  );

  const connectInLinks = Effect.fn("ComputerLinks.connect")(
    (environment: Pick<Environment, "id" | "name">, port: number) =>
      connect<PortClosed>(environment, (session) =>
        remote("computer.connect", client.connect({ session, environment, port })),
      ),
  );

  const reach = Effect.fn("ComputerLinks.reach")((environment: Pick<Environment, "id" | "name">, to: HostPort) =>
    connect<HostClosed>(environment, (session) =>
      remote("computer.reach", client.reach({ session, environment, ...to })),
    ),
  );

  const transport: ComputerLinks["Service"]["transport"] = (environment, options) => (token, events, signal) =>
    run(daemon(environment, token, options?.beside === true, events), { signal });

  const serve = Effect.fnUntraced(function* ({ socket, ...call }: ComputerCall) {
    const { session, send, pull: output } = yield* channel();
    const { pull } = yield* socket.reader;
    const { writeAll } = yield* socket.writer;
    yield* remote("computer.serve", client.serve({ session, ...call })).pipe(
      Effect.catchTag([...runnerFailures, "PortLost"], socketFailure),
    );
    const read = pull.pipe(Effect.flatMap(send), Effect.forever);
    const write = Stream.runForEachArray(Stream.fromPull(Effect.succeed(output)), (frames) =>
      writeToLink(writeAll(frames)),
    );
    yield* Effect.raceFirst(read, write).pipe(Effect.catchTag("PortLost", socketFailure));
  }, Effect.scoped);

  return ComputerLinks.of({
    arrival,
    list,
    waiting,
    allowed,
    deny,
    check,
    say,
    giveBack,
    besides,
    home,
    dismiss,
    invite,
    uninvite,
    invitation,
    present,
    tellRunning,
    whyNoWay,
    measure,
    traceless,
    connect: connectInLinks,
    reach,
    transport,
    serve,
  });
});
