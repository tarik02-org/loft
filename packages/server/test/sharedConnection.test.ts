import { PluginId } from "@loft/domain/Plugin";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as Rpc from "effect/rpc/Rpc";
import { RpcClientError } from "effect/rpc/RpcClientError";
import * as RpcGroup from "effect/rpc/RpcGroup";
import type { FromClientEncoded, FromServerEncoded } from "effect/rpc/RpcMessage";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";

import { serveRpcs, servePluginRpcs } from "../src/rpc/serveRpcs.ts";
import type { ServedPlugin } from "../src/rpc/serveRpcs.ts";
import { sharedWithPlugins } from "../src/rpc/sharedConnection.ts";
import type { PluginEnd } from "../src/rpc/sharedConnection.ts";
import { forFile } from "./support/forFile.ts";
import { openPage } from "./support/loft/openPage.ts";
import { listenAt } from "./support/localServer.ts";

class LoftGroup extends RpcGroup.make(Rpc.make("hello", { success: Schema.String })) {}
class PluginGroup extends RpcGroup.make(
  /** Which version of the plugin answers. */
  Rpc.make("version", { success: Schema.String }),
  Rpc.make("never"),
  Rpc.make("broken"),
  Rpc.make("ticks", { success: Schema.Finite, stream: true }),
) {}

const running = new Map<PluginId, ServedPlugin>();
/** Runs one until what this answers with is done. */
const run = Effect.fnUntraced(function* (id: string, version: string) {
  const plugin = PluginId.make(id);
  const scope = yield* Scope.make();
  const served = yield* servePluginRpcs(PluginGroup, { plugin, counted: (answer) => answer }).pipe(
    Effect.provide(
      PluginGroup.toLayer({
        version: () => Effect.succeed(version),
        never: () => Effect.never,
        broken: () => Effect.die(new Error("broken")),
        ticks: () => Stream.concat(Stream.succeed(1), Stream.never),
      }),
    ),
    Scope.provide(scope),
  );
  running.set(plugin, served);
  // As the host of plugins does: nothing new comes to one that stops.
  return {
    stop: Effect.andThen(
      Effect.sync(() => running.delete(plugin)),
      Scope.close(scope, Exit.void),
    ),
  };
});

const routes = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const { socket } = yield* serveRpcs(LoftGroup, (id) => Effect.sync(() => running.get(id)?.end));
    yield* router.add("GET", "/rpc", socket);
  }),
).pipe(Layer.provide(LoftGroup.toLayer({ hello: () => Effect.succeed("hello") })));
const server = await forFile(
  Layer.build(
    HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(Layer.provideMerge(listenAt(0))),
  ),
);
const { address } = await forFile(Effect.provideContext(HttpServer.HttpServer, server));
const page = openPage(`ws://127.0.0.1:${"port" in address ? address.port : 0}/rpc`);

/** Asks for what never ends, and goes on once it has begun. */
const begin = Effect.fnUntraced(function* (ticks: () => Stream.Stream<number, RpcClientError>) {
  const begun = yield* Latch.make();
  const fiber = yield* ticks().pipe(
    Stream.tap(() => begun.open),
    Stream.runDrain,
    Effect.forkScoped,
  );
  yield* begun.await;
  return fiber;
});

it.live("goes on for all others while a plugin is updated, whose requests are lost or wait for the new one", () =>
  Effect.gen(function* () {
    const first = yield* run("tides", "one");
    const other = yield* run("harbour", "other");
    const { loft, plugin, connections } = yield* page;
    const [hello, tides, harbour] = [
      yield* loft(LoftGroup),
      yield* plugin("tides", PluginGroup),
      yield* plugin("harbour", PluginGroup),
    ];
    expect([yield* hello.hello(), yield* tides.version(), yield* harbour.version()]).toEqual(["hello", "one", "other"]);

    const lost = yield* begin(() => tides.ticks());
    const kept = yield* begin(() => harbour.ticks());
    yield* first.stop;
    // For its half in the page that is a connection that was lost, which it can ask over again.
    expect(yield* Effect.flip(Fiber.join(lost))).toBeInstanceOf(RpcClientError);
    const waiting = yield* Effect.forkScoped(tides.version());
    expect([yield* hello.hello(), yield* harbour.version()]).toEqual(["hello", "other"]);
    expect([waiting.pollUnsafe(), kept.pollUnsafe()]).toEqual([undefined, undefined]);

    const second = yield* run("tides", "two");
    expect(yield* Fiber.join(waiting)).toBe("two");
    expect(yield* tides.version()).toBe("two");
    expect(connections()).toBe(1);
    yield* Effect.all([second.stop, other.stop]);
  }).pipe(Effect.scoped),
);

it.live("has a plugin that is added while a page is open answer there", () =>
  Effect.gen(function* () {
    const { plugin, connections } = yield* page;
    const added = yield* plugin("added", PluginGroup);
    const asked = yield* Effect.forkScoped(added.version());
    const { stop } = yield* run("added", "first");
    expect(yield* Fiber.join(asked)).toBe("first");
    expect(connections()).toBe(1);
    yield* stop;
  }).pipe(Effect.scoped),
);

it.live("keeps what breaks in one plugin, and what keeps it busy, from all others", () =>
  Effect.gen(function* () {
    const both = yield* Effect.all([run("faulty", "one"), run("steady", "one")]);
    const { loft, plugin } = yield* page;
    const [hello, faulty, steady] = [
      yield* loft(LoftGroup),
      yield* plugin("faulty", PluginGroup),
      yield* plugin("steady", PluginGroup),
    ];
    const kept = yield* begin(() => steady.ticks());
    expect((yield* Effect.exit(faulty.broken()))._tag).toBe("Failure");
    // More than one of them answers at once.
    const busy = yield* Effect.forEach(Array.from({ length: 100 }), () => Effect.forkScoped(faulty.never()));
    expect([yield* steady.version(), yield* hello.hello()]).toEqual(["one", "hello"]);
    expect(kept.pollUnsafe()).toBeUndefined();
    yield* Fiber.interruptAll(busy);
    expect(yield* faulty.version()).toBe("one");
    yield* Effect.forEach(both, ({ stop }) => stop);
  }).pipe(Effect.scoped),
);

/** A connection that is only in memory, with what was said over it. */
const inMemory = Effect.gen(function* () {
  const said: Array<FromServerEncoded> = [];
  const disconnects = yield* Queue.make<number>();
  let hear: ((clientId: number, message: FromClientEncoded) => Effect.Effect<void>) | undefined;
  const connection = yield* RpcServer.Protocol.make((write) => {
    hear = write;
    return Effect.succeed({
      disconnects,
      send: (_client, response) => Effect.sync(() => void said.push(response)),
      end: () => Effect.void,
      clientIds: Effect.succeed(new Set([1])),
      initialMessage: Effect.succeedNone,
      supportsAck: true,
      supportsTransferables: false,
      supportsSpanPropagation: true,
      supportsNotifications: true,
      codecFor: RpcSerialization.json.codecFor,
    });
  });
  /** What the plugin was given, and which pages it knows to be gone. */
  const heard: Array<string | number> = [];
  const left: Array<number> = [];
  const end: PluginEnd = {
    hear: (_client, message) =>
      Effect.sync(() => {
        if (message._tag === "Request") {
          heard.push(message.id);
        }
      }),
    leave: (clientId) => Effect.sync(() => void left.push(clientId)),
  };
  const now: { end: PluginEnd | undefined } = { end: undefined };
  const shared = yield* sharedWithPlugins(connection, () => Effect.sync(() => now.end));
  yield* Effect.forkScoped(shared.run(() => Effect.void));
  const say = (message: FromClientEncoded) => Effect.suspend(() => hear?.(1, message) ?? Effect.void);
  const ask = (id: string) => say({ _tag: "Request", id, tag: "tides/list", payload: null, headers: [] });
  return {
    said,
    heard,
    left,
    end,
    now,
    ask,
    interrupt: (requestId: string) => say({ _tag: "Interrupt", requestId }),
    leave: Queue.offer(disconnects, 1),
  };
});

it.effect("hands a plugin that comes back what waited, in its order and without what nobody wants any more", () =>
  Effect.gen(function* () {
    const at = yield* inMemory;
    yield* Effect.forEach(["1", "2", "3"], at.ask);
    yield* at.interrupt("2");
    yield* TestClock.adjust(Duration.seconds(10));
    expect(at.heard).toEqual([]);
    at.now.end = at.end;
    yield* TestClock.adjust(Duration.seconds(1));
    yield* at.ask("4");
    expect(at.heard).toEqual(["1", "3", "4"]);
    yield* at.leave;
    yield* Effect.sync(() => at.left).pipe(
      waitUntil("the plugin to know that the page is gone", (all) => all.length > 0),
    );
    expect(at.left).toEqual([1]);
  }).pipe(Effect.scoped),
);

it.effect("says after half a minute that a plugin does not run", () =>
  Effect.gen(function* () {
    const at = yield* inMemory;
    yield* Effect.forEach(["1", "2"], at.ask);
    yield* TestClock.adjust(Duration.seconds(29));
    expect(at.said).toEqual([]);
    yield* TestClock.adjust(Duration.seconds(2));
    const defect = "The plugin tides does not run";
    expect(at.said).toMatchObject(
      ["1", "2"].map((requestId) => ({ requestId, exit: { _tag: "Failure", cause: [{ _tag: "Die", defect }] } })),
    );
  }).pipe(Effect.scoped),
);
