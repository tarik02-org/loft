/* oxlint-disable effecttsgo/unstable-api-usage -- Effect Cluster */
import { ProviderId } from "@loft/domain/Template";
import { Rejected } from "@loft/domain/error";
import { Vitals } from "@loft/domain/Vitals";
import { ProgramHost, runnerFailures } from "@loft/plugin/server/Programs";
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
import * as Queue from "effect/Queue";
import * as Rpc from "effect/rpc/Rpc";
import { RpcClientDefect, RpcClientError } from "effect/rpc/RpcClientError";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { MicrosandboxRpcs } from "../MicrosandboxRpcs.ts";
import { MachineProblem, StreamId } from "../ProgramRpcs.ts";
import { Invitation, Server } from "../Server.ts";
import { MachineRpcs } from "./programClient.ts";
import type { MachineClient } from "./programClient.ts";
import { AS_IT_COMES } from "./programStreams.ts";
import { Servers } from "./Servers.ts";

const session = { channel: Schema.String };
const provider = { providerId: ProviderId };
const Snapshot = Schema.Struct({
  runner: Schema.String,
  servers: Schema.Array(Schema.Struct({ server: Server, resizes: Schema.Boolean })),
});
const Routes = Entity.fromRpcGroup(
  "LoftMicrosandbox",
  MachineRpcs.omit("taken", "vitals")
    .merge(MicrosandboxRpcs.omit("missing", "addOn"))
    .add(
      Rpc.make("taken", { payload: { stream: StreamId, bytes: Schema.Int }, error: MachineProblem }),
      Rpc.make("vitals", { success: Vitals, error: MachineProblem }),
      Rpc.make("calledBy", { payload: Invitation, success: Schema.UndefinedOr(ProviderId) }),
      Rpc.make("updating", { payload: provider, success: Schema.Boolean }),
      Rpc.make("install", { payload: provider, error: UpdateFailed }),
      Rpc.make("watch", { success: Snapshot, stream: true }),
      Rpc.make("hear", {
        payload: { ...session, origin: Schema.String, pin: Schema.NullOr(Schema.String) },
        success: Schema.Uint8Array,
        stream: true,
      }),
      Rpc.make("frame", { payload: { ...session, bytes: Schema.NullOr(Schema.Uint8Array) }, error: MachineProblem }),
    ),
);

interface Local {
  readonly servers: Servers["Service"];
  readonly changes: SubscriptionRef.SubscriptionRef<number>;
  readonly runner: string;
  readonly here: ReadonlyMap<ProviderId, { readonly client: MachineClient; readonly resizes: boolean }>;
  readonly stopped: Deferred.Deferred<void>;
}

class Registration extends Context.Service<Registration, { current: Local | undefined }>()(
  "@loft/microsandbox/Registration",
) {}

const gone = () => new MachineProblem({ reason: "Unavailable", detail: "The sandbox server is not connected" });
const failed = (error: MachineProblem | RpcClientError) =>
  error._tag === "MachineProblem" ? error : Object.assign(gone(), { cause: error });
const broken = (cause: unknown) =>
  new RpcClientError({ reason: new RpcClientDefect({ message: "The connection to the sandbox server ended", cause }) });
const refusal = (cause: unknown) =>
  Effect.fail(Object.assign(new Rejected({ reason: "Unavailable", detail: "The server isn't responding" }), { cause }));

const register = Effect.fnUntraced(function* (cluster: Sharding.Sharding["Service"], holder: Registration["Service"]) {
  const local = () => {
    const active = holder.current;
    if (active === undefined) {
      throw new Error("Loft Microsandbox is turned off");
    }
    return active;
  };
  const channels = new Map<
    string,
    { incoming: Queue.Queue<Uint8Array, Cause.Done>; ending: Deferred.Deferred<void> }
  >();
  const machine = (headers: Readonly<Record<string, string>>) =>
    Effect.suspend(() => {
      const found = local().here.get(ProviderId.make(headers["x-loft-provider"] ?? ""));
      return found === undefined ? Effect.fail(gone()) : Effect.succeed(found.client);
    });
  const ask = <A>(
    headers: Readonly<Record<string, string>>,
    call: (client: MachineClient) => Effect.Effect<A, MachineProblem | RpcClientError>,
  ) => Effect.mapError(Effect.flatMap(machine(headers), call), failed);
  const read = <A>(
    headers: Readonly<Record<string, string>>,
    call: (client: MachineClient) => Stream.Stream<A, MachineProblem | RpcClientError>,
  ) => Stream.mapError(Stream.unwrap(Effect.map(machine(headers), call)), failed);

  yield* cluster.registerEntity(
    Routes,
    Effect.as(
      Effect.addFinalizer(() => holder.current?.servers.uninvite ?? Effect.void),
      Routes.of({
        servers: () => local().servers.list,
        statuses: () => local().servers.statuses,
        invite: () => local().servers.invite,
        uninvite: () => local().servers.uninvite,
        calledBy: ({ payload }) => local().servers.calledBy(payload),
        newKey: ({ payload }) => local().servers.newKey(payload.providerId),
        limit: ({ payload }) => local().servers.limit(payload.providerId, payload),
        remove: ({ payload }) => local().servers.remove(payload.providerId),
        updating: ({ payload }) =>
          Effect.map(local().servers.updating(payload.providerId), (update) => update !== undefined),
        install: ({ payload }) =>
          Effect.flatMap(local().servers.updating(payload.providerId), (update) =>
            update === undefined
              ? Effect.fail(new UpdateFailed({ detail: "The server is no longer connected" }))
              : update(() => Effect.void),
          ),
        watch: () => {
          const { runner, servers, changes, here, stopped } = local();
          return SubscriptionRef.changes(changes).pipe(
            Stream.mapEffect(() =>
              Effect.map(servers.list, (all) => ({
                runner,
                servers: all.map((server) => ({ server, resizes: here.get(server.providerId)?.resizes === true })),
              })),
            ),
            Stream.interruptWhen(Deferred.await(stopped)),
          );
        },
        hear: ({ payload: { channel, ...call } }) =>
          Stream.unwrap(
            Effect.gen(function* () {
              const { servers, stopped } = local();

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
              const send = (frame: Uint8Array | string | Socket.CloseEvent) =>
                Effect.asVoid(
                  Socket.isCloseEvent(frame)
                    ? Queue.end(outgoing)
                    : Queue.offer(outgoing, typeof frame === "string" ? new TextEncoder().encode(frame) : frame),
                );
              const socket = Socket.make({
                reader: Effect.succeed({
                  pull: Effect.mapError(
                    Queue.takeAll(incoming),
                    (cause) => new Socket.SocketError({ reason: new Socket.SocketReadError({ cause }) }),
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
              return yield* gone();
            }
            if (bytes === null) {
              yield* Deferred.succeed(call.ending, undefined);
            } else if (!(yield* Queue.offer(call.incoming, bytes))) {
              return yield* gone();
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
  servers: Servers["Service"],
  here: Local["here"],
  changes: Local["changes"],
  mirror: (server: Server, client: MachineClient, resizes: boolean) => Effect.Effect<void>,
  forget: (id: ProviderId) => Effect.Effect<void>,
) {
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
      holder.current = { servers, here, runner, changes, stopped };
    }),
    () =>
      Effect.sync(() => {
        holder.current = undefined;
        Deferred.doneUnsafe(stopped, Effect.void);
      }),
  );
  const route = (yield* cluster.value.makeClient(Routes))("servers");

  type Failure = Effect.Error<ReturnType<typeof route.servers>>;
  const ask = <A>(call: Effect.Effect<A, Failure | MachineProblem>) =>
    call.pipe(Effect.catchTag(runnerFailures, (cause) => Effect.fail(broken(cause))));
  const read = <A>(call: Stream.Stream<A, Failure | MachineProblem>) =>
    call.pipe(Stream.catchTag(runnerFailures, (cause) => Stream.fail(broken(cause))));

  // Stream numbers are unique only on the runner that issued them.
  const named = <A extends { readonly stream: StreamId }>(payload: A) => ({
    ...payload,
    stream: StreamId.make(`${runner}-${payload.stream}`),
  });

  const machine = (providerId: ProviderId): MachineClient => {
    const options = { headers: { "x-loft-provider": providerId } };
    const reading = { ...options, ...AS_IT_COMES };
    return {
      create: (payload) => ask(route.create(payload, options)),
      wake: (payload) => ask(route.wake(payload, options)),
      sleep: (payload) => ask(route.sleep(payload, options)),
      resize: (payload) => ask(route.resize(payload, options)),
      destroy: (payload) => ask(route.destroy(payload, options)),
      list: () => ask(route.list(undefined, options)),
      vitals: () => Effect.mapError(route.vitals(undefined, options), broken),
      run: (payload) => read(route.run(named(payload), reading)),
      connect: (payload) => read(route.connect(named(payload), reading)),
      reach: (payload) => read(route.reach(named(payload), reading)),
      send: (payload) => ask(route.send(named(payload), options)),
      end: (payload) => ask(route.end(named(payload), options)),
      taken: (payload) => Effect.mapError(route.taken(named(payload), options), broken),
    };
  };

  const mirrored = new Map<ProviderId, (typeof Snapshot.Type)["servers"][number]>();
  yield* route.watch().pipe(
    Stream.runForEach(
      Effect.fnUntraced(function* (snapshot) {
        const keep = new Set(snapshot.servers.map(({ server }) => server.providerId));
        for (const id of mirrored.keys()) {
          if (!keep.has(id)) {
            mirrored.delete(id);
            yield* forget(id);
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
    Effect.catchTag(runnerFailures, (cause) => Effect.logWarning("Lost track of sandbox servers", cause)),
    // A shard move interrupts the old stream. The next one starts with the entire list.
    Effect.catchCauseIf(Cause.hasInterruptsOnly, () => Effect.void),
    Effect.andThen(Effect.sleep("1 second")),
    Effect.forever,
    Effect.forkScoped,
  );

  return Servers.of({
    list: Effect.orDie(route.servers()),
    statuses: Effect.orDie(route.statuses()),
    invite: route.invite().pipe(Effect.catchTag(runnerFailures, refusal)),
    uninvite: Effect.orDie(route.uninvite()),
    calledBy: (invitation) => Effect.orDie(route.calledBy(invitation)),
    newKey: (providerId) => route.newKey({ providerId }).pipe(Effect.catchTag(runnerFailures, refusal)),
    limit: (providerId, said) => route.limit({ providerId, ...said }).pipe(Effect.catchTag(runnerFailures, refusal)),
    remove: (providerId) => route.remove({ providerId }).pipe(Effect.catchTag(runnerFailures, refusal)),
    updating: (providerId) =>
      Effect.map(Effect.orDie(route.updating({ providerId })), (available) =>
        available
          ? (say) =>
              Effect.andThen(
                say("Downloading"),
                route
                  .install({ providerId })
                  .pipe(
                    Effect.catchTag(runnerFailures, (cause) =>
                      Effect.fail(
                        Object.assign(new UpdateFailed({ detail: "The server isn't responding" }), { cause }),
                      ),
                    ),
                  ),
              )
          : undefined,
      ),
    hear: Effect.fnUntraced(
      function* ({ socket, ending, ...call }) {
        const channel = yield* random.uuidV4();
        const pull = yield* Socket.readerBytes(socket);
        const { writeAll } = yield* socket.writer;
        const output = yield* Stream.toPull(route.hear({ channel, ...call }));
        // The first outbound frame is the signed protocol challenge.
        yield* writeAll(yield* output);

        yield* Effect.andThen(ending, route.frame({ channel, bytes: null })).pipe(
          Effect.ignore({ log: true }),
          Effect.forkScoped,
        );
        const relay = pull.pipe(
          Effect.flatMap((frames) =>
            Effect.forEach(frames, (bytes) => route.frame({ channel, bytes }), { discard: true }),
          ),
          Effect.forever,
        );
        return yield* Effect.raceFirst(relay, Effect.forever(Effect.flatMap(output, writeAll)));
      },
      Effect.scoped,
      Effect.ignore({ log: "Debug" }),
    ),
  });
});
