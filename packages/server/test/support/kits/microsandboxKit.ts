import type { PortConnection } from "@loft/plugin/server/PortConnection";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { MachineId, MachineProblem, ProgramRpcs, PROTOCOL } from "@loft/plugin-microsandbox/ProgramRpcs";
import type { Printed, Received, StreamId } from "@loft/plugin-microsandbox/ProgramRpcs";
import { layerMessagePack } from "@loft/plugin-microsandbox/server/messagePack";
import { makeOnEnvironments } from "@loft/plugin-microsandbox/server/onEnvironments";
import type { Together } from "@loft/plugin-microsandbox/Server";
import { microsandboxPlugin } from "@loft/plugin-microsandbox/server/plugin";
import { Servers } from "@loft/plugin-microsandbox/server/Servers";
import { EnvironmentId } from "@loft/domain/Environment";
import { waitFor } from "@loft/domain/testing/waiting";
import type { EnvironmentProvider, ProviderError } from "@loft/plugin/server/EnvironmentProvider";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as Signature from "effect/crypto/Signature";
import * as Base64 from "effect/encoding/Base64";
import * as NetAddress from "effect/net/NetAddress";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Socket from "effect/socket/Socket";
import * as SocketServer from "effect/socket/SocketServer";

import { connectLocally, reachLocally } from "../../../src/environments/localPort.ts";
import { hastened } from "../hastened.ts";
import { lettingOut } from "../lettingOut.ts";

const app = lettingOut([microsandboxPlugin], Servers);
const hosts = lettingOut([microsandboxPlugin], makeOnEnvironments, "hosts");
/** What the app reaches through the plugin's own requests. */
export const microsandboxServers = app.services;
export const serversOnEnvironments = hosts.services;
export const microsandboxPlugins = [microsandboxPlugin, app.plugin, hosts.plugin];

/** How often a server looks whether a program was removed, and for how long it lets one go by itself. */
const WAITS = hastened("5 seconds");
const ORIGIN = "https://loft.example.com";
const HUNG_UP = new Socket.SocketError({ reason: new Socket.SocketCloseError({ code: 1006 }) });

/** Two ends of a connection, without a network between. */
const makeLine = Effect.gen(function* () {
  const isOver = yield* Deferred.make<never, Socket.SocketError>();
  const [here, there] = [yield* Queue.unbounded<string | Uint8Array>(), yield* Queue.unbounded<string | Uint8Array>()];
  const end = (from: typeof here, to: typeof here) => {
    const write = (chunk: string | Uint8Array | Socket.CloseEvent) =>
      Socket.isCloseEvent(chunk) ? Deferred.fail(isOver, HUNG_UP) : Queue.offer(to, chunk);
    return Socket.make({
      reader: Effect.succeed({
        pull: Effect.raceFirst(
          Effect.map(Queue.take(from), (one): [string | Uint8Array] => [one]),
          Deferred.await(isOver),
        ),
        upgrade: () => Effect.void,
      }),
      writer: Effect.succeed({
        write: (chunk) => Effect.asVoid(write(chunk)),
        writeAll: (chunks) => Effect.forEach(chunks, write, { discard: true }),
      }),
    });
  };
  return { loft: end(here, there), program: end(there, here), hangUp: Deferred.fail(isOver, HUNG_UP) };
});

const problem = ({ reason, detail }: ProviderError) => new MachineProblem({ reason, detail });

export interface Says {
  readonly invitation?: string;
  /** What it says that it was called by. */
  readonly origin?: string;
  /** Of the key that answered it. */
  readonly pin?: string;
  /** Of the key that Loft has answered with. */
  readonly answeredWith?: string;
  readonly protocol?: number;
  readonly hasRuntime?: boolean;
  readonly version?: string;
  /** Why it is back in the place of a newer one. */
  readonly notUpdated?: string;
  /** Why it does not take a newer one. Else it ends by that. Without this it knows nothing of that. */
  readonly refuses?: string | null;
  /** On which it runs, and what it goes by where a person has said nothing. */
  readonly system?: string;
  readonly usual?: Together;
  /** What is wrong there though machines run. */
  readonly trouble?: string;
  /** Why it doesn't know which machines it has. */
  readonly lost?: string;
  /** Its key is so old that Loft should ask for another one. */
  readonly wantsNewKey?: boolean;
  /** Never hears that Loft has its next key. */
  readonly isDeaf?: boolean;
  /** Does not go when it is told to, nor answer that. */
  readonly stays?: boolean;
}

/** How much room each takes that sleeps. */
export const ASLEEP_BYTES = 4096;

/** Loft Microsandbox as Loft hears it, over other machines: those of `machinery.ts` are folders here. */
export const makeProgram = Effect.fnUntraced(function* (machines: EnvironmentProvider) {
  const signature = yield* Signature.Signature;
  const makePair = Effect.gen(function* () {
    const { publicKey, privateKey } = yield* signature.generateKeyPair(Signature.ed25519);
    return { key: yield* Signature.toBytes(publicKey), privateKey };
  });
  /** `next` until Loft has said that it has it. */
  const keys = { now: yield* makePair, next: undefined as Effect.Success<typeof makePair> | undefined };
  const signedBy = ({ privateKey }: Effect.Success<typeof makePair>, text: string) =>
    Effect.orDie(signature.sign(privateKey, new TextEncoder().encode(text)));
  const nextIn = Effect.fnUntraced(function* (text: string) {
    if (keys.next === undefined) {
      return undefined;
    }
    const whole = `${text}\n${Base64.encode(keys.next.key)}`;
    return {
      key: keys.next.key,
      signature: yield* signedBy(keys.next, whole),
      former: yield* signedBy(keys.now, whole),
    };
  });
  const refOf = Effect.fnUntraced(function* (id: MachineId) {
    const found = (yield* Effect.mapError(machines.list, problem)).find(({ label }) => MachineId.make(label) === id);
    return found?.ref ?? (yield* new MachineProblem({ reason: "Missing", detail: "There is no such machine" }));
  });
  const does =
    <A>(ask: (ref: string) => Effect.Effect<A, ProviderError>) =>
    ({ id }: { readonly id: MachineId }) =>
      Effect.flatMap(refOf(id), (ref) => Effect.mapError(ask(ref), problem));

  /** Calls once. It is heard until it hangs up, or the scope closes. */
  const call = Effect.fnUntraced(function* ({
    invitation,
    origin = ORIGIN,
    pin,
    answeredWith,
    protocol = PROTOCOL,
    hasRuntime = true,
    version = "1.0.0",
    notUpdated,
    refuses,
    stays = false,
    wantsNewKey = false,
    isDeaf = false,
    system,
    usual,
    trouble,
    lost,
  }: Says = {}) {
    const scope = yield* Effect.scope;
    const line = yield* makeLine;
    const words = yield* Queue.unbounded<string>();
    const heardWord = (word: string) => Effect.asVoid(Queue.offer(words, word));
    const ending = yield* Deferred.make<void>();
    type Input = (bytes: Uint8Array | undefined) => Effect.Effect<void>;
    const inputs = new Map<StreamId, Input>();
    const inputOf = Effect.fnUntraced(function* (stream: StreamId) {
      return (
        inputs.get(stream) ??
        (yield* new MachineProblem({ reason: "Missing", detail: "Nobody reads from it any more" }))
      );
    });

    const at = pin === undefined ? origin : `${origin}\n${pin}`;
    const textOf = (server: string, challenge: string) =>
      `loft-microsandbox ${protocol}\n${at}\n${server}\n${challenge}`;
    const joined = (stream: StreamId, connecting: Effect.Effect<PortConnection, unknown, Scope.Scope>) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const connection = yield* Effect.mapError(
            connecting,
            () => new MachineProblem({ reason: "Refused", detail: "Nobody listens there" }),
          );
          const said = yield* Queue.unbounded<Uint8Array | undefined>();
          inputs.set(stream, (bytes) => Effect.asVoid(Queue.offer(said, bytes)));
          const sent = Stream.fromQueue(said).pipe(
            Stream.takeWhile((bytes) => bytes !== undefined),
            Stream.run(connection.input),
          );
          yield* Effect.forkScoped(sent);
          const received = Stream.map(connection.output, (bytes): Received => ({ _tag: "Bytes", bytes }));
          return Stream.concat(Stream.make<[Received]>({ _tag: "Connected" }), Stream.orDie(received));
        }),
      );
    const handlers = ProgramRpcs.toLayer({
      hello: Effect.fnUntraced(function* ({ server, challenge }) {
        const text = textOf(server, challenge);
        const next = yield* nextIn(text);
        return {
          protocol,
          version,
          notUpdated: notUpdated ?? null,
          updates: refuses !== undefined,
          name: "kvm",
          arch: "x86_64",
          key: keys.now.key,
          signature: yield* signedBy(keys.now, text),
          ...(next === undefined ? {} : { next }),
          wantsNewKey,
          resizes: machines.resize !== undefined,
          ...(system === undefined ? {} : { system }),
          usual: usual ?? null,
          invitation: invitation ?? null,
          hasRuntime,
          problem: null,
        };
      }),
      welcome: () => heardWord("welcome"),
      refuse: () => Effect.andThen(heardWord("refuse"), Effect.asVoid(line.hangUp)),
      nextKey: Effect.fnUntraced(function* ({ server, challenge }) {
        keys.next ??= yield* Effect.orDie(makePair);
        const next = yield* nextIn(textOf(server, challenge));
        return next ?? (yield* new MachineProblem({ reason: "Unavailable", detail: "There is no next key" }));
      }),
      keyTaken: Effect.fnUntraced(function* ({ key }) {
        if (!isDeaf && keys.next !== undefined && Base64.encode(keys.next.key) === Base64.encode(key)) {
          keys.now = keys.next;
          keys.next = undefined;
        }
        yield* heardWord("keyTaken");
      }),
      another: () => heardWord("another"),
      update: Effect.fnUntraced(function* ({ file }) {
        yield* heardWord(`update ${file}`);
        yield* typeof refuses === "string"
          ? new MachineProblem({ reason: "Refused", detail: refuses })
          : Effect.asVoid(line.hangUp);
      }),
      leave: () => Effect.andThen(heardWord("leave"), stays ? Effect.never : Effect.void),
      list: () =>
        (lost === undefined
          ? Effect.mapError(machines.list, problem)
          : Effect.fail(new MachineProblem({ reason: "Unavailable", detail: lost }))
        ).pipe(
          Effect.map((all) => ({
            machines: all.map(({ label, state }) => ({
              id: MachineId.make(label),
              state: state === "hot" ? ("awake" as const) : ("asleep" as const),
              takes: state === "hot" ? null : ASLEEP_BYTES,
            })),
            trouble: trouble ?? null,
          })),
        ),
      limits: ({ cpus, memoryMb, diskGb }) => heardWord(`limits ${cpus} ${memoryMb} ${diskGb}`),
      vitals: () =>
        Effect.succeed({
          system: "Debian 14",
          startedAt: null,
          processor: { used: 0.25, threads: 32 },
          load: null,
          memory: { used: 1024 ** 3, size: 4 * 1024 ** 3 },
          disks: [{ folder: "~", free: 1024, size: 4096 }],
        }),
      create: ({ id, image, cpus, memoryMb, diskMb, idleSeconds }) =>
        machines
          .create({
            label: EnvironmentId.make(id),
            image,
            cpus,
            memoryMb,
            diskGb: (diskMb ?? 0) / 1024,
            abandonedAfter: Duration.seconds(idleSeconds),
          })
          .pipe(Effect.mapError(problem), Effect.asVoid),
      wake: does(machines.start),
      sleep: does(machines.cool),
      resize: ({ id, cpus, memoryMb, diskMb, onlyAsks, mayRestart }) =>
        does((ref) =>
          machines.resize === undefined
            ? Effect.succeed("live" as const)
            : machines.resize(
                ref,
                {
                  ...(cpus === null ? {} : { cpus }),
                  ...(memoryMb === null ? {} : { memoryMb }),
                  ...(diskMb === null ? {} : { diskGb: diskMb / 1024 }),
                },
                onlyAsks ? "ask" : mayRestart ? "restart" : "live",
              ),
        )({ id }),
      destroy: ({ id }) =>
        does(machines.destroy)({ id }).pipe(
          Effect.catchIf(
            ({ reason }) => reason === "Missing",
            () => Effect.void,
          ),
        ),
      run: ({ id, stream, argv }) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const printed = yield* Queue.unbounded<Printed>();
            const say = (_tag: "Stdout" | "Stderr") => (bytes: Uint8Array) => {
              Queue.offerUnsafe(printed, { _tag, bytes });
            };
            const on = { stdout: say("Stdout"), stderr: say("Stderr") };
            const program = yield* Effect.mapError(machines.open(yield* refOf(id), argv, on), problem);
            inputs.set(stream, (bytes) => (bytes === undefined ? program.closeInput : program.write(bytes)));
            yield* Effect.addFinalizer(() => Effect.sync(() => inputs.delete(stream)));
            // In one line with what it printed, which comes before its end.
            yield* program.exited.pipe(
              Effect.flatMap((code) => Queue.offer(printed, { _tag: "Ended", code })),
              Effect.forkScoped,
            );
            return Stream.make<[Printed]>({ _tag: "Started" }).pipe(
              Stream.concat(Stream.fromQueue(printed)),
              Stream.takeUntil(({ _tag }) => _tag === "Ended"),
            );
          }),
        ),
      connect: ({ stream, port }) => joined(stream, connectLocally(port)),
      // The names of the machine are those of this one.
      reach: ({ stream, host, port }) => joined(stream, reachLocally({ host, port })),
      send: ({ stream, bytes }) => Effect.flatMap(inputOf(stream), (input) => input(bytes)),
      end: ({ stream }) => Effect.flatMap(inputOf(stream), (input) => input(undefined)),
      taken: () => Effect.void,
    });
    const socketServer = SocketServer.SocketServer.of({
      address: NetAddress.unixPathAddress("here"),
      run: (handler) => Effect.andThen(Effect.ignore(handler(line.program)), Effect.never),
    });
    yield* RpcServer.layer(ProgramRpcs).pipe(
      Layer.provide([handlers, RpcServer.layerProtocolSocketServer]),
      Layer.provide([layerMessagePack, Layer.succeed(SocketServer.SocketServer, socketServer)]),
      Layer.launch,
      Effect.forkIn(scope),
    );
    const heard = yield* (yield* Servers)
      .hear({ origin: ORIGIN, pin: answeredWith ?? null, socket: line.loft, ending: Deferred.await(ending) })
      .pipe(Effect.scoped, Effect.provideService(Clock.Clock, WAITS), Effect.forkIn(scope));
    return {
      /** What Loft said next. */
      word: Queue.take(words).pipe(waitFor("a word of Loft")),
      /** The server of Loft is told to stop. */
      end: Deferred.succeed(ending, undefined),
      /** Loft has hung up. */
      over: Fiber.await(heard).pipe(waitFor("Loft to hang up")),
      /** It is gone, and Loft knows. */
      hangUp: Effect.andThen(line.hangUp, Fiber.await(heard).pipe(waitFor("Loft to know that it is gone"))),
    };
  });
  return {
    call,
    /** By which it is known, as far as it knows. */
    key: () => Base64.encode(keys.now.key),
    /** As one that has a copy of its files of now. */
    copy: Effect.sync(() => {
      const { now, next } = keys;
      return Effect.sync(() => Object.assign(keys, { now, next }));
    }),
    /** In a scope of its own, for a program that comes and goes. */
    stay: Effect.fnUntraced(function* (says?: Says) {
      const scope = yield* Scope.make();
      const called = yield* Scope.provide(call(says), scope);
      return { ...called, gone: Effect.andThen(called.hangUp, Scope.close(scope, Exit.void)) };
    }),
  };
}, Effect.provide(NodeCrypto.layer));
