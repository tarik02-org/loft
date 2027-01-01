/* oxlint-disable effecttsgo/unstable-api-usage -- Effect Cluster */
import type { Transport, TransportEvents } from "@earendil-works/pi-env";
import { Computer, Invitation, WaitingComputer } from "@loft/domain/Computer";
import type { Environment } from "@loft/domain/Environment";
import { EnvironmentId, EnvironmentUnavailable } from "@loft/domain/Environment";
import { Vitals } from "@loft/domain/Vitals";
import { HostClosed, PortClosed, PortLost } from "@loft/plugin/server/PortConnection";
import type { PortConnection } from "@loft/plugin/server/PortConnection";
import { runnerFailures } from "@loft/plugin/server/Programs";
import * as Cause from "effect/Cause";
import type {
  AlreadyProcessingMessage,
  EntityNotAssignedToRunner,
  MailboxFull,
  PersistenceError,
} from "effect/cluster/ClusterError";
import * as Entity from "effect/cluster/Entity";
import * as Sharding from "effect/cluster/Sharding";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Pull from "effect/Pull";
import * as Queue from "effect/Queue";
import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as Scope from "effect/Scope";
import * as Sink from "effect/Sink";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";

import { ComputerLinks } from "./ComputerLinks.ts";
import { MachineClosed, unavailable } from "./failures.ts";
import { RunningWord } from "./linkWords.ts";
import type { OpenComputers } from "./openComputers.ts";

type RunnerFailure = MailboxFull | AlreadyProcessingMessage | PersistenceError | EntityNotAssignedToRunner;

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
const bytesFields = Schema.NullOr(Schema.Uint8Array);
const portFields = { ...sessionFields, environment: Named, port: Schema.Int };

// The computer's identity isn't known until it answers a challenge. Invitations, waiting computers
// and live links therefore move together. Nothing here is persistent or replayed after a disconnect.
const Links = Entity.make("LoftComputerLinks", [
  Rpc.make("list", { success: Schema.Array(Computer) }),
  Rpc.make("waiting", { success: Schema.Array(WaitingComputer) }),
  Rpc.make("allowed", { payload: { ...keyFields, ...idFields } }),
  Rpc.make("deny", { payload: keyFields }),
  Rpc.make("check", { payload: { environment: Named, evenIfPaused: Schema.Boolean }, error: EnvironmentUnavailable }),
  Rpc.make("say", { payload: { ...idFields, word: Schema.Literals(["pause", "resume", "stop", "newKey"]) } }),
  Rpc.make("giveBack", { payload: { ...idFields, path: Schema.String } }),
  Rpc.make("besides", { payload: idFields, success: Schema.Array(Schema.String) }),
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
    success: Frame,
    error: Socket.SocketError,
    stream: true,
  }),
  Rpc.make("open", {
    payload: { ...sessionFields, environment: Named, token: Schema.String, beside: Schema.Boolean },
    success: Schema.NullOr(Frame),
    error: EnvironmentUnavailable,
    stream: true,
  }),
  Rpc.make("connect", {
    payload: portFields,
    success: bytesFields,
    error: Schema.Union([EnvironmentUnavailable, PortClosed, PortLost]),
    stream: true,
  }),
  Rpc.make("reach", {
    payload: { ...portFields, host: Schema.String },
    success: bytesFields,
    error: Schema.Union([EnvironmentUnavailable, HostClosed, PortLost]),
    stream: true,
  }),
  Rpc.make("write", {
    payload: { ...sessionFields, frames: Schema.NullOr(Schema.NonEmptyArray(Frame)) },
    error: PortLost,
  }),
]);

const socketFailure = (cause: Cause.Done | RunnerFailure | PortLost) =>
  Effect.fail(new Socket.SocketError({ reason: new Socket.SocketReadError({ cause }) }));

const lost = (cause: RunnerFailure | Cause.Done | EnvironmentUnavailable | HostClosed | PortClosed) =>
  Effect.fail(new PortLost({ cause }));

const broken = (environment: Named, cause: RunnerFailure | PortLost | Cause.Done) =>
  unavailable(environment, "Unreachable", "the connection to Loft Link was lost", cause);

const ask = <A>(environment: Named, call: Effect.Effect<A, EnvironmentUnavailable | RunnerFailure>) =>
  call.pipe(Effect.catchTag(runnerFailures, (cause) => Effect.fail(broken(environment, cause))));

type PortFailure = EnvironmentUnavailable | PortLost | RunnerFailure | HostClosed | PortClosed;

const portOutput = (pull: Pull.Pull<readonly [Uint8Array | null, ...(Uint8Array | null)[]], PortFailure>) =>
  Stream.fromPull(
    Effect.succeed(
      pull.pipe(
        Effect.catchTag([...runnerFailures, "Done", "EnvironmentUnavailable", "HostClosed", "PortClosed"], lost),
        Effect.flatMap(([frame]) => (frame === null ? Effect.fail(Cause.Done()) : Effect.succeed([frame] as const))),
      ),
    ),
  );

export const routeComputers = Effect.fn("routeComputers")(function* (
  local: ComputerLinks["Service"],
  open: Pick<OpenComputers, "open">,
) {
  const cluster = yield* Effect.serviceOption(Sharding.Sharding);
  if (Option.isNone(cluster)) {
    return local;
  }

  const random = yield* SecureRandom.SecureRandom;
  const provide = Effect.provideService(Sharding.Sharding, cluster.value);
  const inputs = new Map<string, Queue.Queue<Frame, Cause.Done>>();
  const input = Effect.fnUntraced(function* (name: string) {
    const queue = yield* Queue.bounded<Frame, Cause.Done>(16);
    yield* Effect.acquireRelease(
      Effect.sync(() => inputs.set(name, queue)),
      () =>
        Effect.sync(() => {
          inputs.delete(name);
          Queue.shutdownUnsafe(queue);
        }),
    );
    return queue;
  });

  const forward = Effect.fnUntraced(function* (name: string, connection: PortConnection) {
    const incoming = yield* input(name);
    const failed = Stream.fromQueue(incoming).pipe(
      Stream.filter(Predicate.isUint8Array),
      Stream.run(connection.input),
      Effect.andThen(Effect.never),
    );
    // Ports can half-close. Keep the write side until the caller closes its scope.
    return Stream.make(null).pipe(
      Stream.concat(connection.output),
      Stream.concat(Stream.make(null)),
      Stream.concat(Stream.never),
      Stream.interruptWhen(failed),
    );
  });

  const handlers = Effect.as(
    Effect.addFinalizer(() => local.uninvite),
    Links.of({
      list: () => local.list,
      waiting: () => local.waiting,
      allowed: ({ payload }) => local.allowed(payload.key, payload.id),
      deny: ({ payload }) => local.deny(payload.key),
      check: ({ payload }) => local.check(payload.environment, payload),
      say: ({ payload }) => local.say(payload.id, payload.word),
      giveBack: ({ payload }) => local.giveBack(payload.id, payload.path),
      besides: ({ payload }) => local.besides(payload.id),
      dismiss: () => local.dismiss,
      invite: () => local.invite,
      uninvite: () => local.uninvite,
      invitation: () => local.invitation,
      present: () => local.present,
      tellRunning: ({ payload }) => local.tellRunning(payload.id, payload.commands),
      whyNoWay: ({ payload }) => local.whyNoWay(payload.id),
      measure: ({ payload }) => local.measure(payload.id),
      traceless: ({ payload }) => local.traceless(payload),
      write: ({ payload: { session, frames } }) =>
        Effect.gen(function* () {
          const queue = inputs.get(session);
          if (queue === undefined) {
            return yield* new PortLost({});
          }
          if (frames === null) {
            return yield* Effect.asVoid(Queue.end(queue));
          }
          for (const frame of frames) {
            if (!(yield* Queue.offer(queue, frame))) {
              return yield* new PortLost({});
            }
          }
        }),
      serve: ({ payload: { session, ...call } }) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const incoming = yield* input(session);
            const outgoing = yield* Queue.bounded<Frame, Cause.Done>(16);
            const socket = Socket.make({
              reader: Effect.succeed({
                pull: Effect.catchTag(Queue.takeAll(incoming), "Done", socketFailure),
                upgrade: Socket.SocketUpgradeError.unsupported,
              }),
              writer: Effect.succeed({
                write: (frame) =>
                  Effect.asVoid(Socket.isCloseEvent(frame) ? Queue.end(outgoing) : Queue.offer(outgoing, frame)),
                writeAll: (frames) => Effect.asVoid(Queue.offerAll(outgoing, frames)),
              }),
            });

            return Stream.interruptWhen(Stream.fromQueue(outgoing), Effect.scoped(local.serve({ ...call, socket })));
          }),
        ),
      open: ({ payload: { session, environment, token, beside } }) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const incoming = yield* input(session);
            const outgoing = yield* Queue.unbounded<Frame, Cause.Done>();
            const transport = yield* Effect.acquireRelease(
              open.open(
                environment,
                token,
                {
                  data: (bytes) => {
                    Queue.offerUnsafe(outgoing, bytes);
                  },
                  log: () => {},
                  end: (reason) => {
                    Queue.offerUnsafe(outgoing, String(reason));
                    Queue.endUnsafe(outgoing);
                  },
                },
                { beside },
              ),
              (current) => Effect.sync(() => current.close()),
            );
            yield* Stream.runForEach(Stream.fromQueue(incoming), (frame) =>
              Effect.sync(() => {
                if (Predicate.isUint8Array(frame)) {
                  transport.write(frame);
                }
              }),
            ).pipe(Effect.forkScoped);
            return Stream.concat(Stream.make(null), Stream.fromQueue(outgoing));
          }),
        ),
      connect: ({ payload }) =>
        Stream.unwrap(
          Effect.flatMap(local.connect(payload.environment, payload.port), (connection) =>
            forward(payload.session, connection),
          ),
        ),
      reach: ({ payload }) =>
        Stream.unwrap(
          Effect.flatMap(local.reach(payload.environment, payload), (connection) =>
            forward(payload.session, connection),
          ),
        ),
    }),
  );
  const owner = Links.toLayer(handlers, {
    concurrency: "unbounded",
    disableFatalDefects: true,
    maxIdleTime: Duration.infinity,
  });

  yield* Layer.build(owner).pipe(provide);
  const client = (yield* Links.client.pipe(provide))("computers");
  const run = Effect.runPromiseWith(yield* Effect.context());

  const write = (session: string, frames: readonly [Uint8Array, ...Uint8Array[]] | null) =>
    client.write({ session, frames }).pipe(Effect.catchTag(runnerFailures, lost));

  const connect = Effect.fnUntraced(function* <E extends HostClosed | PortClosed>(
    environment: Named,
    call: (session: string) => Stream.Stream<Uint8Array | null, EnvironmentUnavailable | PortLost | RunnerFailure | E>,
  ) {
    const session = yield* random.uuidV4();
    const pull = yield* Stream.toPull(Stream.rechunk(call(session), 1));
    yield* pull.pipe(
      Effect.catchIf(
        (cause): cause is RunnerFailure | PortLost | Cause.Done =>
          Cause.isDone(cause) || cause._tag === "PortLost" || runnerFailures.some((tag) => tag === cause._tag),
        (cause) => Effect.fail(broken(environment, cause)),
      ),
    );

    const connection: PortConnection = {
      output: portOutput(pull),
      input: Sink.forEachArray((frames: readonly [Uint8Array, ...Uint8Array[]]) => write(session, frames)).pipe(
        Sink.mapEffect(() => write(session, null)),
      ),
    };
    return connection;
  });

  const daemon = Effect.fnUntraced(function* (
    environment: Named,
    token: string,
    beside: boolean,
    events: TransportEvents,
  ) {
    const scope = yield* Scope.make();
    return yield* Effect.gen(function* () {
      const session = yield* random.uuidV4();
      const writes = yield* Queue.unbounded<Uint8Array>();
      const pull = yield* Stream.toPull(Stream.rechunk(client.open({ session, environment, token, beside }), 1));

      const closed = (cause: RunnerFailure | Cause.Done | PortLost | EnvironmentUnavailable) =>
        new MachineClosed(cause._tag === "EnvironmentUnavailable" ? cause : broken(environment, cause));
      yield* pull.pipe(
        Effect.catchTag([...runnerFailures, "Done", "EnvironmentUnavailable"], (cause) => Effect.fail(closed(cause))),
      );

      const reading = Effect.gen(function* () {
        for (;;) {
          const [frame] = yield* pull;
          if (Predicate.isString(frame)) {
            return frame;
          }
          if (frame !== null) {
            events.data(frame);
          }
        }
      });

      const writing = Queue.takeAll(writes).pipe(
        Effect.flatMap((frames) => client.write({ session, frames })),
        Effect.forever,
      );

      yield* Effect.raceFirst(reading, writing).pipe(
        Effect.catchTag([...runnerFailures, "Done", "PortLost", "EnvironmentUnavailable"], (cause) =>
          Effect.succeed(closed(cause)),
        ),
        Effect.tap((reason) => Effect.sync(() => events.end(reason))),
        Effect.forkScoped,
      );
      const transport: Transport = {
        write: (data) => {
          Queue.offerUnsafe(writes, data);
        },
        close: () => run(Scope.close(scope, Exit.void)),
      };
      return transport;
    }).pipe(
      Scope.provide(scope),
      Effect.onError(() => Scope.close(scope, Exit.void)),
    );
  });

  return ComputerLinks.of({
    arrival: local.arrival,
    list: Effect.orDie(client.list()),
    waiting: Effect.orDie(client.waiting()),
    allowed: (key, id) => Effect.orDie(client.allowed({ key, id })),
    deny: (key) => Effect.orDie(client.deny({ key })),
    check: (environment, options) =>
      ask(environment, client.check({ environment, evenIfPaused: options?.evenIfPaused === true })),
    say: (id, word) => Effect.orDie(client.say({ id, word })),
    giveBack: (id, path) => Effect.orDie(client.giveBack({ id, path })),
    besides: (id) => Effect.orDie(client.besides({ id })),
    dismiss: Effect.orDie(client.dismiss()),
    invite: Effect.orDie(client.invite()),
    uninvite: Effect.orDie(client.uninvite()),
    invitation: Effect.orDie(client.invitation()),
    present: Effect.orDie(client.present()),
    tellRunning: (id, commands) => Effect.orDie(client.tellRunning({ id, commands })),
    whyNoWay: (id) => Effect.orDie(client.whyNoWay({ id })),
    measure: (id) => Effect.orDie(client.measure({ id })),
    traceless: (environment) => ask(environment, client.traceless(environment)),
    connect: (environment, port) =>
      connect<PortClosed>(environment, (session) => client.connect({ session, environment, port })),
    reach: (environment, to) =>
      connect<HostClosed>(environment, (session) => client.reach({ session, environment, ...to })),
    transport: (environment, options) => (token, events, signal) =>
      run(daemon(environment, token, options?.beside === true, events), { signal }),
    serve: Effect.fnUntraced(function* ({ socket, ...call }) {
      const session = yield* random.uuidV4();
      const { pull } = yield* socket.reader;
      const { writeAll } = yield* socket.writer;
      // A server always sends a challenge before the computer speaks.
      const output = yield* Stream.toPull(client.serve({ session, ...call }));
      const relay = output.pipe(
        Pull.catchDone(() => Effect.succeed(null)),
        Effect.catchTag(runnerFailures, socketFailure),
        Effect.flatMap((frames) => (frames === null ? Effect.succeed(false) : Effect.as(writeAll(frames), true))),
      );
      if (!(yield* relay)) {
        return;
      }

      const read = pull.pipe(
        Effect.flatMap((frames) =>
          Effect.catchTag(client.write({ session, frames }), [...runnerFailures, "PortLost"], socketFailure),
        ),
        Effect.forever,
      );
      yield* Effect.raceFirst(
        read,
        Effect.gen(function* () {
          while (yield* relay) {
            continue;
          }
        }),
      );
    }),
  });
});
