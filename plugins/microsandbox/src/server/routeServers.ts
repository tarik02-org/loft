/* oxlint-disable effecttsgo/unstable-api-usage -- Effect Cluster */
import { type DatabaseAway, orDieAway } from "@loft/database/Store";
import { Rejected } from "@loft/domain/error";
import { ProviderId } from "@loft/domain/Template";
import { Vitals } from "@loft/domain/Vitals";
import {
  ProgramHost,
  runnerFailures,
  remote,
  remoteStream,
  required,
  type RunnerFailure,
} from "@loft/plugin/server/Programs";
import { UpdateFailed } from "@loft/plugin/server/Updatables";
import * as Cause from "effect/Cause";
import * as Entity from "effect/cluster/Entity";
import * as Sharding from "effect/cluster/Sharding";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Rpc from "effect/rpc/Rpc";
import { RpcClientDefect, RpcClientError } from "effect/rpc/RpcClientError";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import type * as PubSub from "effect/PubSub";

import { MicrosandboxRpcs } from "../MicrosandboxRpcs.ts";
import { MachineId, MachineProblem, StreamId } from "../ProgramRpcs.ts";
import { Invitation, Server } from "../Server.ts";
import { MachineRpcs } from "./programClient.ts";
import type { MachineClient } from "./programClient.ts";
import { Batch, Disconnected, makeSessions, machineEndpoint } from "./runnerStreams.ts";
import { AS_IT_COMES } from "./programStreams.ts";
import { Servers } from "./Servers.ts";

const session = { stream: StreamId };
const position = { ...session, sequence: Schema.Int };
const machineCall = { id: MachineId };
const Open = Schema.Union([
  Schema.TaggedStruct("Run", { ...machineCall, argv: Schema.Array(Schema.String) }),
  Schema.TaggedStruct("Connect", { ...machineCall, port: Schema.Int }),
  Schema.TaggedStruct("Reach", { ...machineCall, port: Schema.Int, host: Schema.String }),
  Schema.TaggedStruct("Hear", { origin: Schema.String, pin: Schema.NullOr(Schema.String) }),
]);
const provider = { providerId: ProviderId };

class Mirrored extends Schema.Class<Mirrored, { readonly brand: unique symbol }>("Mirrored")({
  server: Server,
  resizes: Schema.Boolean,
}) {}

const Snapshot = Schema.Struct({
  runner: Schema.String,
  servers: Schema.Array(Mirrored),
});

class SnapshotUnavailable extends Schema.TaggedError<SnapshotUnavailable>()("SnapshotUnavailable", {
  reason: Schema.Literals(["DatabaseAway", "TimeoutError"]),
}) {}

export const Routes = Entity.fromRpcGroup(
  "LoftMicrosandbox",
  MachineRpcs.omit("taken", "vitals", "send", "end", "run", "reach", "connect")
    .merge(MicrosandboxRpcs.omit("missing", "addOn"))
    .add(
      Rpc.make("vitals", { success: Vitals, error: MachineProblem }),
      Rpc.make("calledBy", { payload: Invitation, success: Schema.UndefinedOr(ProviderId) }),
      Rpc.make("updating", { payload: provider, success: Schema.Boolean }),
      Rpc.make("install", { payload: provider, error: UpdateFailed }),
      Rpc.make("watch", { success: Snapshot, error: SnapshotUnavailable, stream: true }),
      Rpc.make("streamOpen", { payload: { ...session, call: Open }, error: MachineProblem }),
      Rpc.make("streamRead", { payload: position, success: Batch, error: MachineProblem }),
      Rpc.make("streamWrite", {
        payload: { ...position, bytes: Schema.NullOr(Schema.Uint8Array) },
        error: MachineProblem,
      }),
      Rpc.make("streamClose", { payload: session }),
    ),
);

export type LocalServers = Omit<Servers["Service"], "list"> & {
  readonly list: Effect.Effect<ReadonlyArray<Server>, DatabaseAway>;
};

interface Local {
  readonly sessions: Effect.Success<typeof makeSessions>;
  readonly snapshot: LocalServers["list"];
  readonly servers: Servers["Service"];
  readonly changes: PubSub.PubSub<void>;
  readonly runner: string;
  readonly here: ReadonlyMap<ProviderId, { readonly client: MachineClient; readonly resizes: boolean }>;
  readonly stopped: Deferred.Deferred<void>;
}

class Registration extends Context.Service<Registration, { current: Local | undefined }>()(
  "@loft/microsandbox/Registration",
) {}

export { Disconnected } from "./runnerStreams.ts";

class RunnerRejected extends Rejected {
  override cause: RunnerFailure | undefined = undefined;
}

class InstallFailed extends UpdateFailed {
  override cause: RunnerFailure | undefined = undefined;
}

export const installFailed = (cause: RunnerFailure) => {
  const problem = new InstallFailed({ detail: "The server isn't responding" });
  problem.cause = cause;
  return Effect.fail(problem);
};

const broken = (cause: RunnerFailure) =>
  new RpcClientError({ reason: new RpcClientDefect({ message: "The connection to the sandbox server ended", cause }) });

export const refusal = (cause: RunnerFailure) => {
  const problem = new RunnerRejected({ reason: { _tag: "Unavailable" }, detail: "The server isn't responding" });
  problem.cause = cause;
  return Effect.fail(problem);
};

const askRunner = <A>(
  operation: string,
  call: Effect.Effect<A, RunnerFailure | MachineProblem>,
  duration?: Duration.Input,
) => remote(operation, call, duration).pipe(Effect.catchTag(runnerFailures, (cause) => Effect.fail(broken(cause))));

const register = Effect.fnUntraced(function* (cluster: Sharding.Sharding["Service"], holder: Registration["Service"]) {
  const enabled = Effect.suspend(() =>
    holder.current === undefined
      ? Effect.fail(new Rejected({ reason: { _tag: "TurnedOff" }, detail: "Loft Microsandbox is turned off" }))
      : Effect.succeed(holder.current.servers),
  );

  const updating = (id: ProviderId) => holder.current?.servers.updating(id) ?? Effect.undefined;

  const machine = (headers: Readonly<Record<string, string>>) =>
    Effect.suspend(() => {
      const found = holder.current?.here.get(ProviderId.make(headers["x-loft-provider"] ?? ""));
      return found === undefined ? Effect.fail(Disconnected.lost()) : Effect.succeed(found.client);
    });

  const ask = <A>(
    headers: Readonly<Record<string, string>>,
    call: (client: MachineClient) => Effect.Effect<A, MachineProblem | RpcClientError>,
  ) =>
    Effect.flatMap(machine(headers), call).pipe(
      Effect.catchTag("RpcClientError", (cause) => Effect.fail(Disconnected.lost(cause))),
    );

  yield* cluster.registerEntity(
    Routes,
    Effect.gen(function* () {
      const active = new Set<Effect.Effect<void>>();
      yield* Effect.addFinalizer(() => holder.current?.servers.uninvite ?? Effect.void);
      yield* Effect.addFinalizer(() => Effect.all([...active], { discard: true }));

      return Routes.of({
        servers: () => holder.current?.servers.list ?? Effect.succeed([]),
        statuses: () => holder.current?.servers.statuses ?? Effect.succeed([]),
        invite: () => Effect.flatMap(enabled, (servers) => servers.invite),
        uninvite: () => holder.current?.servers.uninvite ?? Effect.void,
        calledBy: ({ payload }) => holder.current?.servers.calledBy(payload) ?? Effect.undefined,
        newKey: ({ payload }) => Effect.flatMap(enabled, (servers) => servers.newKey(payload.providerId)),
        limit: ({ payload }) => Effect.flatMap(enabled, (servers) => servers.limit(payload.providerId, payload)),
        remove: ({ payload }) => Effect.flatMap(enabled, (servers) => servers.remove(payload.providerId)),
        updating: ({ payload }) => Effect.map(updating(payload.providerId), (update) => update !== undefined),
        install: ({ payload }) =>
          Effect.flatMap(updating(payload.providerId), (update) =>
            update === undefined
              ? Effect.fail(new UpdateFailed({ detail: "The server is no longer connected" }))
              : update(() => Effect.void),
          ),
        watch: () => {
          if (holder.current === undefined) {
            return Stream.empty;
          }

          const { runner, snapshot, changes, here, stopped } = holder.current;
          const readSnapshot = snapshot.pipe(
            Effect.timeout("15 seconds"),
            Effect.catchTag(["DatabaseAway", "TimeoutError"], ({ _tag }) =>
              Effect.fail(new SnapshotUnavailable({ reason: _tag })),
            ),
          );

          return Stream.fromPubSub(changes).pipe(
            Stream.mapEffect(() =>
              Effect.map(readSnapshot, (all) => ({
                runner,
                servers: all.map(
                  (server) => new Mirrored({ server, resizes: here.get(server.providerId)?.resizes === true }),
                ),
              })),
            ),
            Stream.interruptWhen(Deferred.await(stopped)),
          );
        },
        streamRead: ({ payload }) =>
          holder.current?.sessions.read(payload.stream, payload.sequence) ?? Effect.fail(Disconnected.lost()),
        streamWrite: ({ payload }) =>
          holder.current?.sessions.write(payload.stream, payload.sequence, payload.bytes) ??
          Effect.fail(Disconnected.lost()),
        streamClose: ({ payload }) => holder.current?.sessions.close(payload.stream) ?? Effect.void,
        streamOpen: ({ headers, payload: { stream, call } }) =>
          Effect.gen(function* () {
            if (holder.current === undefined) {
              return yield* Disconnected.lost();
            }

            const { servers, sessions } = holder.current;
            const close = sessions.close(stream);
            const track = Effect.acquireRelease(
              Effect.sync(() => active.add(close)),
              () => Effect.sync(() => active.delete(close)),
            );

            if (call._tag !== "Hear") {
              const client = yield* machine(headers);
              const output =
                call._tag === "Run"
                  ? client.run({ ...call, stream }, AS_IT_COMES)
                  : call._tag === "Reach"
                    ? client.reach({ ...call, stream }, AS_IT_COMES)
                    : client.connect({ ...call, stream }, AS_IT_COMES);
              return yield* sessions.start(stream, Effect.andThen(track, machineEndpoint(client, stream, output)));
            }

            const incoming = yield* Queue.bounded<Uint8Array, Cause.Done>(16);
            const outgoing = yield* Queue.bounded<Uint8Array, Cause.Done>(16);
            const ending = yield* Deferred.make<void>();

            const send = (frame: Uint8Array | string | Socket.CloseEvent) => {
              if (Socket.isCloseEvent(frame)) {
                return Effect.asVoid(Queue.end(outgoing));
              }

              const bytes = Predicate.isString(frame) ? new TextEncoder().encode(frame) : frame;
              return Queue.offer(outgoing, bytes).pipe(
                Effect.flatMap((sent) =>
                  sent
                    ? Effect.void
                    : Effect.fail(
                        new Socket.SocketError({
                          reason: new Socket.SocketWriteError({ cause: Disconnected.lost() }),
                        }),
                      ),
                ),
              );
            };

            const socket = Socket.make({
              reader: Effect.succeed({
                pull: Queue.takeAll(incoming).pipe(
                  Effect.catchTag("Done", (cause) =>
                    Effect.fail(new Socket.SocketError({ reason: new Socket.SocketReadError({ cause }) })),
                  ),
                ),
                upgrade: Socket.SocketUpgradeError.unsupported,
              }),
              writer: Effect.succeed({
                write: send,
                writeAll: (frames) => Effect.forEach(frames, send, { discard: true }),
              }),
            });

            return yield* sessions.start(
              stream,
              Effect.as(track, {
                output: Stream.fromQueue(outgoing).pipe(
                  Stream.interruptWhen(
                    Effect.scoped(servers.hear({ ...call, socket, ending: Deferred.await(ending) })),
                  ),
                  Stream.map((bytes) => ({ _tag: "Bytes" as const, bytes })),
                  Stream.ensuring(
                    Effect.sync(() => {
                      Queue.shutdownUnsafe(incoming);
                      Queue.shutdownUnsafe(outgoing);
                    }),
                  ),
                ),
                send: (bytes: Uint8Array | null) =>
                  bytes === null
                    ? Effect.asVoid(Deferred.succeed(ending, undefined))
                    : Effect.flatMap(Queue.offer(incoming, bytes), (sent) =>
                        sent ? Effect.void : Effect.fail(Disconnected.lost()),
                      ),
              }),
            );
          }),
        create: ({ headers, payload }) => ask(headers, (client) => client.create(payload)),
        wake: ({ headers, payload }) => ask(headers, (client) => client.wake(payload)),
        sleep: ({ headers, payload }) => ask(headers, (client) => client.sleep(payload)),
        resize: ({ headers, payload }) => ask(headers, (client) => client.resize(payload)),
        destroy: ({ headers, payload }) => ask(headers, (client) => client.destroy(payload)),
        list: ({ headers }) => ask(headers, (client) => client.list()),
        vitals: ({ headers }) => ask(headers, (client) => client.vitals()),
      });
    }),
    { concurrency: "unbounded", disableFatalDefects: true, maxIdleTime: Duration.infinity },
  );
});

export const routeServers = Effect.fn("routeServers")(function* (
  local: LocalServers,
  here: Local["here"],
  changes: Local["changes"],
  mirror: (server: Server, client: MachineClient, resizes: boolean) => Effect.Effect<void>,
  forget: (id: ProviderId) => Effect.Effect<void>,
) {
  const servers = Servers.of({ ...local, list: orDieAway(local.list) });
  const cluster = yield* Effect.serviceOption(Sharding.Sharding);
  const host = yield* ProgramHost;
  if (Option.isNone(cluster) || host === undefined) {
    return servers;
  }

  const random = yield* SecureRandom.SecureRandom;
  const runner = yield* random.uuidV4();
  const stopped = yield* Deferred.make<void>();
  const present = Context.getOrUndefined(host.registrations, Registration);
  const holder = present ?? Registration.of({ current: undefined });
  if (present === undefined) {
    yield* Scope.provide(register(cluster.value, holder), host.scope);
    host.registrations = Context.add(host.registrations, Registration, holder);
  }

  const sessions = yield* makeSessions;
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      holder.current = { sessions, servers, snapshot: local.list, here, runner, changes, stopped };
    }),
    () =>
      Effect.sync(() => {
        holder.current = undefined;
        Deferred.doneUnsafe(stopped, Effect.void);
      }),
  );

  const route = (yield* cluster.value.makeClient(Routes))("servers");

  const open = Effect.fnUntraced(function* (call: typeof Open.Type, providerId?: ProviderId) {
    const stream = StreamId.make(yield* random.uuidV4());
    const options = providerId === undefined ? {} : { headers: { "x-loft-provider": providerId } };
    yield* Effect.addFinalizer(() =>
      remote("microsandbox.close", route.streamClose({ stream }), "3 seconds").pipe(
        Effect.catchTag(runnerFailures, () => Effect.void),
      ),
    );
    yield* askRunner("microsandbox.open", route.streamOpen({ stream, call }, options));

    const read = (sequence: number) => askRunner("microsandbox.read", route.streamRead({ stream, sequence }));
    const lost = yield* Deferred.make<never, MachineProblem | RpcClientError>();

    // A downstream port can be backpressured indefinitely, without requesting the next batch.
    yield* Effect.sleep("10 seconds").pipe(
      Effect.andThen(() => read(-1)),
      Effect.forever,
      Effect.tapError((error) => Deferred.fail(lost, error)),
      Effect.forkScoped,
    );

    const batches = Stream.unfold(0, (sequence) =>
      Effect.map(read(sequence), (batch) => (batch === null ? undefined : ([batch, sequence + 1] as const))),
    ).pipe(Stream.flattenIterable);
    const output = remoteStream("microsandbox.handshake", batches).pipe(
      Stream.catchTag("PersistenceError", (cause) => Stream.fail(broken(cause))),
      Stream.interruptWhen(Deferred.await(lost)),
    );

    const lock = yield* Semaphore.make(1);
    let next = 0;
    let failed: MachineProblem | RpcClientError | undefined;

    const send = Effect.fnUntraced(
      function* (bytes: Uint8Array | null) {
        if (failed !== undefined) {
          return yield* failed;
        }
        return yield* askRunner(
          "microsandbox.write",
          route.streamWrite({ stream, sequence: next++, bytes }),
          "5 minutes",
        ).pipe(
          Effect.tapError((error) => {
            failed = error;
            return error._tag === "RpcClientError" || error.reason === "Unavailable"
              ? Deferred.fail(lost, error)
              : Effect.void;
          }),
        );
      },
      Semaphore.withPermits(lock, 1),
    );

    return { output, send };
  });

  const machine = (providerId: ProviderId): MachineClient => {
    const options = { headers: { "x-loft-provider": providerId } };
    const active = new Map<StreamId, Effect.Success<ReturnType<typeof open>>["send"]>();

    const start = (stream: StreamId, call: typeof Open.Type) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const { output, send } = yield* open(call, providerId);
          active.set(stream, send);
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              active.delete(stream);
            }),
          );
          return output;
        }),
      );

    const send = (stream: StreamId, bytes: Uint8Array | null) =>
      Effect.suspend(() => active.get(stream)?.(bytes) ?? Effect.fail(Disconnected.lost()));

    return {
      create: (payload) => askRunner("microsandbox.create", route.create(payload, options), "30 minutes"),
      wake: (payload) => askRunner("microsandbox.wake", route.wake(payload, options), "5 minutes"),
      sleep: (payload) => askRunner("microsandbox.sleep", route.sleep(payload, options), "5 minutes"),
      resize: (payload) => askRunner("microsandbox.resize", route.resize(payload, options), "5 minutes"),
      destroy: (payload) => askRunner("microsandbox.destroy", route.destroy(payload, options), "5 minutes"),
      list: () => askRunner("microsandbox.list", route.list(undefined, options)),
      vitals: () => askRunner("microsandbox.vitals", route.vitals(undefined, options)),
      run: ({ stream, ...payload }) =>
        start(stream, { _tag: "Run", ...payload }).pipe(
          Stream.filter((item) => item._tag !== "Connected" && item._tag !== "Bytes"),
        ),
      connect: ({ stream, ...payload }) =>
        start(stream, { _tag: "Connect", ...payload }).pipe(
          Stream.filter((item) => item._tag === "Connected" || item._tag === "Bytes"),
        ),
      reach: ({ stream, ...payload }) =>
        start(stream, { _tag: "Reach", ...payload }).pipe(
          Stream.filter((item) => item._tag === "Connected" || item._tag === "Bytes"),
        ),
      send: ({ stream, bytes }) => send(stream, bytes),
      end: ({ stream }) => send(stream, null),
      taken: () => Effect.void,
    };
  };

  const mirrored = new Map<ProviderId, Mirrored>();

  // Without a final snapshot a lost owner would leave its providers marked as connected.
  const disconnected = Effect.gen(function* () {
    for (const [id, { server, resizes }] of mirrored) {
      if (server.state !== "Here" || here.has(id)) {
        continue;
      }

      const away = new Mirrored({ server: { ...server, state: "Away", problem: null }, resizes });
      yield* mirror(away.server, machine(id), resizes);
      mirrored.set(id, away);
    }
  });

  let unavailable = false;
  yield* remoteStream("microsandbox.watch", route.watch(undefined, { streamBufferSize: 1 })).pipe(
    Stream.runForEach(
      Effect.fnUntraced(function* (snapshot) {
        unavailable = false;
        const keep = new Set(snapshot.servers.map(({ server }) => server.providerId));
        for (const id of mirrored.keys()) {
          if (!keep.has(id)) {
            mirrored.delete(id);
            if (!here.has(id)) {
              yield* forget(id);
            }
          }
        }
        for (const next of snapshot.servers) {
          const { server, resizes } = next;
          const id = server.providerId;
          if (snapshot.runner === runner && (here.has(id) || !mirrored.has(id))) {
            mirrored.delete(id);
            continue;
          }
          if (!Equal.equals(mirrored.get(id), next)) {
            yield* mirror(server, machine(id), resizes);
            mirrored.set(id, next);
          }
        }
      }),
    ),
    Effect.catchTag("SnapshotUnavailable", ({ reason }) => {
      if (unavailable) {
        return Effect.void;
      }
      unavailable = true;
      return Effect.logWarning("Cannot refresh sandbox servers", { reason });
    }),
    Effect.catchTag(runnerFailures, () => Effect.void),
    // A shard move interrupts the old stream. The next one starts with the entire list.
    Effect.catchCauseIf(Cause.hasInterruptsOnly, () => Effect.void),
    Effect.andThen(disconnected),
    Effect.andThen(Effect.sleep("1 second")),
    Effect.forever,
    Effect.forkScoped,
  );

  return Servers.of({
    list: required("microsandbox.servers", route.servers()),
    statuses: required("microsandbox.statuses", route.statuses()),
    invite: remote("microsandbox.invite", route.invite()).pipe(Effect.catchTag(runnerFailures, refusal)),
    uninvite: required("microsandbox.uninvite", route.uninvite()),
    calledBy: (invitation) => required("microsandbox.calledBy", route.calledBy(invitation)),
    newKey: (providerId) =>
      remote("microsandbox.newKey", route.newKey({ providerId }), "30 seconds").pipe(
        Effect.catchTag(runnerFailures, refusal),
      ),
    limit: (providerId, said) =>
      remote("microsandbox.limit", route.limit({ providerId, ...said })).pipe(Effect.catchTag(runnerFailures, refusal)),
    remove: (providerId) =>
      remote("microsandbox.remove", route.remove({ providerId })).pipe(Effect.catchTag(runnerFailures, refusal)),
    updating: (providerId) =>
      Effect.map(required("microsandbox.updating", route.updating({ providerId })), (available) =>
        available
          ? (say) =>
              Effect.andThen(
                say("Downloading"),
                remote("microsandbox.install", route.install({ providerId }), "10 minutes").pipe(
                  Effect.catchTag(runnerFailures, installFailed),
                ),
              )
          : undefined,
      ),
    hear: Effect.fnUntraced(
      function* ({ socket, ending, ...call }) {
        const { output, send } = yield* open({ _tag: "Hear", ...call });
        const pull = yield* Socket.readerBytes(socket);
        const { writeAll } = yield* socket.writer;
        const frames = yield* Stream.toPull(
          output.pipe(
            Stream.filter((item) => item._tag === "Bytes"),
            Stream.map((item) => item.bytes),
          ),
        );
        const write = Effect.flatMap(frames, (batch) => Effect.timeout(writeAll(batch), "15 seconds"));

        // The signed challenge must reach the program before its first reply.
        yield* write;
        yield* Effect.andThen(ending, () => send(null)).pipe(Effect.forkScoped);

        const relay = pull.pipe(
          Effect.flatMap((batch) => Effect.forEach(batch, send, { discard: true })),
          Effect.forever,
        );

        return yield* Effect.raceFirst(relay, Effect.forever(write));
      },
      Effect.scoped,
      (call) => Effect.raceFirst(call, Deferred.await(stopped)),
      Effect.catchTag(["RpcClientError", "MachineProblem", "Done", "SocketError", "TimeoutError"], () => Effect.void),
    ),
  });
});
