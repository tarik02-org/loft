/* oxlint-disable effecttsgo/unstable-api-usage -- Effect Cluster */
import type { NonEmptyReadonlyArray } from "effect/Array";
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
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import type * as PubSub from "effect/PubSub";

import { MicrosandboxRpcs } from "../MicrosandboxRpcs.ts";
import { MachineProblem, StreamId } from "../ProgramRpcs.ts";
import { Invitation, Server } from "../Server.ts";
import { MachineRpcs } from "./programClient.ts";
import type { MachineClient } from "./programClient.ts";
import { AS_IT_COMES } from "./programStreams.ts";
import { Servers } from "./Servers.ts";

const session = { channel: Schema.String };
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
  MachineRpcs.omit("taken", "vitals")
    .merge(MicrosandboxRpcs.omit("missing", "addOn"))
    .add(
      Rpc.make("taken", { payload: { stream: StreamId, bytes: Schema.Int }, error: MachineProblem }),
      Rpc.make("vitals", { success: Vitals, error: MachineProblem }),
      Rpc.make("calledBy", { payload: Invitation, success: Schema.UndefinedOr(ProviderId) }),
      Rpc.make("updating", { payload: provider, success: Schema.Boolean }),
      Rpc.make("install", { payload: provider, error: UpdateFailed }),
      Rpc.make("watch", { success: Snapshot, error: SnapshotUnavailable, stream: true }),
      Rpc.make("hear", {
        payload: { ...session, origin: Schema.String, pin: Schema.NullOr(Schema.String) },
        success: Schema.Uint8Array,
        stream: true,
      }),
      Rpc.make("frame", { payload: { ...session, bytes: Schema.NullOr(Schema.Uint8Array) }, error: MachineProblem }),
    ),
);

export type LocalServers = Omit<Servers["Service"], "list"> & {
  readonly list: Effect.Effect<ReadonlyArray<Server>, DatabaseAway>;
};

interface Local {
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

// These causes are local; none are fields in the RPC schemas.
export class Disconnected extends MachineProblem {
  override cause: RpcClientError | undefined = undefined;

  static lost(cause?: RpcClientError) {
    const problem = new Disconnected({ reason: "Unavailable", detail: "The sandbox server is not connected" });
    problem.cause = cause;
    return problem;
  }
}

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

const readRunner = <A>(operation: string, call: Stream.Stream<A, RunnerFailure | MachineProblem>) =>
  remoteStream(operation, call).pipe(Stream.catchTag(runnerFailures, (cause) => Stream.fail(broken(cause))));

const register = Effect.fnUntraced(function* (cluster: Sharding.Sharding["Service"], holder: Registration["Service"]) {
  const enabled = Effect.suspend(() =>
    holder.current === undefined
      ? Effect.fail(new Rejected({ reason: { _tag: "TurnedOff" }, detail: "Loft Microsandbox is turned off" }))
      : Effect.succeed(holder.current.servers),
  );

  const updating = (id: ProviderId) => holder.current?.servers.updating(id) ?? Effect.undefined;

  const channels = new Map<
    string,
    { incoming: Queue.Queue<Uint8Array, Cause.Done>; ending: Deferred.Deferred<void> }
  >();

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

  const read = <A>(
    headers: Readonly<Record<string, string>>,
    call: (client: MachineClient) => Stream.Stream<A, MachineProblem | RpcClientError>,
  ) =>
    Stream.unwrap(Effect.map(machine(headers), call)).pipe(
      Stream.catchTag("RpcClientError", (cause) => Stream.fail(Disconnected.lost(cause))),
    );

  yield* cluster.registerEntity(
    Routes,
    Effect.as(
      Effect.addFinalizer(() => holder.current?.servers.uninvite ?? Effect.void),
      Routes.of({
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
        hear: ({ payload: { channel, ...call } }) =>
          Stream.unwrap(
            Effect.gen(function* () {
              if (holder.current === undefined) {
                return Stream.empty;
              }

              const { servers, stopped } = holder.current;

              const incoming = yield* Queue.bounded<Uint8Array, Cause.Done>(16);
              const outgoing = yield* Queue.bounded<Uint8Array, Cause.Done>(16);
              const ending = yield* Deferred.make<void>();

              yield* Effect.acquireRelease(
                Effect.sync(() => channels.set(channel, { incoming, ending })),
                () =>
                  Effect.sync(() => {
                    channels.delete(channel);
                    Queue.shutdownUnsafe(incoming);
                    Queue.shutdownUnsafe(outgoing);
                  }),
              );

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

              return Stream.interruptWhen(
                Stream.fromQueue(outgoing),
                Effect.raceFirst(
                  Deferred.await(stopped),
                  Effect.scoped(servers.hear({ ...call, socket, ending: Deferred.await(ending) })),
                ),
              );
            }),
          ),
        frame: ({ payload: { channel, bytes } }) =>
          Effect.gen(function* () {
            const call = channels.get(channel);

            if (call === undefined) {
              return yield* Disconnected.lost();
            }
            if (bytes === null) {
              yield* Deferred.succeed(call.ending, undefined);
            } else if (!(yield* Queue.offer(call.incoming, bytes))) {
              return yield* Disconnected.lost();
            }
          }),
        create: ({ headers, payload }) => ask(headers, (client) => client.create(payload)),
        wake: ({ headers, payload }) => ask(headers, (client) => client.wake(payload)),
        sleep: ({ headers, payload }) => ask(headers, (client) => client.sleep(payload)),
        resize: ({ headers, payload }) => ask(headers, (client) => client.resize(payload)),
        destroy: ({ headers, payload }) => ask(headers, (client) => client.destroy(payload)),
        list: ({ headers }) => ask(headers, (client) => client.list()),
        vitals: ({ headers }) => ask(headers, (client) => client.vitals()),
        run: ({ headers, payload }) => read(headers, (client) => client.run(payload, AS_IT_COMES)),
        connect: ({ headers, payload }) => read(headers, (client) => client.connect(payload, AS_IT_COMES)),
        reach: ({ headers, payload }) => read(headers, (client) => client.reach(payload, AS_IT_COMES)),
        send: ({ headers, payload }) => ask(headers, (client) => client.send(payload)),
        end: ({ headers, payload }) => ask(headers, (client) => client.end(payload)),
        taken: ({ headers, payload }) => ask(headers, (client) => client.taken(payload)),
      }),
    ),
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

  yield* Effect.acquireRelease(
    Effect.sync(() => {
      holder.current = { servers, snapshot: local.list, here, runner, changes, stopped };
    }),
    () =>
      Effect.sync(() => {
        holder.current = undefined;
        Deferred.doneUnsafe(stopped, Effect.void);
      }),
  );

  const route = (yield* cluster.value.makeClient(Routes))("servers");

  // Stream numbers are unique only on the runner that issued them.
  const named = <A extends { readonly stream: StreamId }>(payload: A) => ({
    ...payload,
    stream: StreamId.make(`${runner}-${payload.stream}`),
  });

  const machine = (providerId: ProviderId): MachineClient => {
    const options = { headers: { "x-loft-provider": providerId } };
    const reading = { ...options, streamBufferSize: 1 };

    return {
      create: (payload) => askRunner("microsandbox.create", route.create(payload, options), "30 minutes"),
      wake: (payload) => askRunner("microsandbox.wake", route.wake(payload, options), "5 minutes"),
      sleep: (payload) => askRunner("microsandbox.sleep", route.sleep(payload, options), "5 minutes"),
      resize: (payload) => askRunner("microsandbox.resize", route.resize(payload, options), "5 minutes"),
      destroy: (payload) => askRunner("microsandbox.destroy", route.destroy(payload, options), "5 minutes"),
      list: () => askRunner("microsandbox.list", route.list(undefined, options)),
      vitals: () => askRunner("microsandbox.vitals", route.vitals(undefined, options)),
      run: (payload) => readRunner("microsandbox.run", route.run(named(payload), reading)),
      connect: (payload) => readRunner("microsandbox.connect", route.connect(named(payload), reading)),
      reach: (payload) => readRunner("microsandbox.reach", route.reach(named(payload), reading)),
      send: (payload) => askRunner("microsandbox.send", route.send(named(payload), options), "5 minutes"),
      end: (payload) => askRunner("microsandbox.end", route.end(named(payload), options)),
      taken: (payload) => askRunner("microsandbox.taken", route.taken(named(payload), options)),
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
        const channel = yield* random.uuidV4();
        const pull = yield* Socket.readerBytes(socket);
        const { writeAll } = yield* socket.writer;
        const output = yield* Stream.toPull(
          remoteStream("microsandbox.hear", route.hear({ channel, ...call }, { streamBufferSize: 1 })),
        );
        const write = (frames: NonEmptyReadonlyArray<Uint8Array>) => Effect.timeout(writeAll(frames), "15 seconds");

        // The first outbound frame is the signed protocol challenge.
        yield* write(yield* output);

        yield* Effect.andThen(ending, remote("microsandbox.ending", route.frame({ channel, bytes: null }))).pipe(
          Effect.catchTag([...runnerFailures, "MachineProblem"], () => Effect.void),
          Effect.forkScoped,
        );

        const relay = pull.pipe(
          Effect.flatMap((frames) =>
            Effect.forEach(frames, (bytes) => remote("microsandbox.frame", route.frame({ channel, bytes })), {
              discard: true,
            }),
          ),
          Effect.forever,
        );

        return yield* Effect.raceFirst(relay, Effect.forever(Effect.flatMap(output, write)));
      },
      Effect.scoped,
      (call) => Effect.raceFirst(call, Deferred.await(stopped)),
      Effect.catchTag([...runnerFailures, "MachineProblem", "Done", "SocketError", "TimeoutError"], () => Effect.void),
    ),
  });
});
