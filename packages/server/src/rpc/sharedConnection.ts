import { ofPlugin, stoppedExit } from "@loft/domain/pluginLine";
import type { PluginId } from "@loft/domain/Plugin";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import type * as Scope from "effect/Scope";
import type { FromClientEncoded, FromServerEncoded, RequestEncoded, ResponseExitEncoded } from "effect/rpc/RpcMessage";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";

// One connection of a page is for Loft and for all plugins. Each plugin has a server of its own behind it, as these come
// and go while the connection stays, and what breaks in one is of no matter to the others.

/** How long a request waits for a plugin that is just being updated, or is not up yet. */
const PATIENCE = Duration.seconds(30);
const LOOKS = Duration.millis(200);

type Say = (response: FromServerEncoded) => Effect.Effect<void>;

/** A plugin's end of the connections that it has a part in. */
export interface PluginEnd {
  readonly hear: (clientId: number, message: FromClientEncoded, say: Say) => Effect.Effect<void>;
  readonly leave: (clientId: number) => Effect.Effect<void>;
}

/** What a plugin's server runs on, and the end that others give it requests by. */
export const makePluginEnd: Effect.Effect<
  { readonly protocol: RpcServer.Protocol["Service"]; readonly end: PluginEnd },
  never,
  Scope.Scope
> = Effect.gen(function* () {
  const clients = new Map<number, Say>();
  const disconnects = yield* Queue.make<number>();
  let take: Parameters<RpcServer.Protocol["Service"]["run"]>[0] | undefined;
  const protocol = yield* RpcServer.Protocol.make((write) => {
    take = write;
    return Effect.succeed({
      disconnects,
      send: (clientId, response) => clients.get(clientId)?.(response) ?? Effect.void,
      end: () => Effect.void,
      clientIds: Effect.sync(() => new Set(clients.keys())),
      initialMessage: Effect.succeedNone,
      supportsAck: true,
      supportsTransferables: false,
      supportsSpanPropagation: true,
      supportsNotifications: true,
      codecFor: RpcSerialization.json.codecFor,
    });
  });
  return {
    protocol,
    end: {
      hear: (clientId, message, say) =>
        Effect.suspend(() => {
          clients.set(clientId, say);
          return take?.(clientId, message) ?? Effect.void;
        }),
      leave: (clientId) =>
        Effect.suspend(() => {
          clients.delete(clientId);
          return Queue.offer(disconnects, clientId);
        }),
    },
  };
});

/** What was asked of a plugin and has no whole answer yet. */
interface Open {
  readonly clientId: number;
  readonly request: RequestEncoded;
  readonly plugin: PluginId;
  /** Who answers; nothing while the plugin is waited for. */
  end: PluginEnd | undefined;
}
/** What there is of plugins for one connection. */
interface Page {
  /** Those that it has asked, which are to know when it is gone. */
  readonly ends: Map<PluginId, PluginEnd>;
  /** What waits for a plugin, and hands it all that was asked meanwhile. */
  readonly waits: Map<PluginId, Fiber.Fiber<void>>;
}

const died = (requestId: string | number, defect: unknown): ResponseExitEncoded => ({
  _tag: "Exit",
  requestId,
  exit: { _tag: "Failure", cause: [{ _tag: "Die", defect }] },
});
const keyOf = (clientId: number, requestId: string | number) => `${clientId}/${typeof requestId}/${requestId}`;

/** Hands what is for plugins to them, and all else to whoever runs on what this answers with. */
export const sharedWithPlugins = Effect.fnUntraced(function* (
  connection: RpcServer.Protocol["Service"],
  endOf: (plugin: PluginId) => Effect.Effect<PluginEnd | undefined>,
) {
  const scope = yield* Effect.scope;
  /** In the order in which it was asked. */
  const opens = new Map<string, Open>();
  const pages = new Map<number, Page>();
  const pageOf = (clientId: number): Page => {
    const page = pages.get(clientId) ?? { ends: new Map(), waits: new Map() };
    pages.set(clientId, page);
    return page;
  };
  /** What a connection has open with one that answers, or what waits there for a plugin. */
  const opened = (isMeant: (open: Open) => boolean) => [...opens].filter(([, open]) => isMeant(open));

  const disconnects = yield* Queue.make<number>();
  yield* Queue.take(connection.disconnects).pipe(
    Effect.tap((clientId) => {
      const { ends, waits } = pageOf(clientId);
      pages.delete(clientId);
      opened((open) => open.clientId === clientId).forEach(([key]) => opens.delete(key));
      return Effect.andThen(
        Fiber.interruptAll(waits.values()),
        Effect.forEach(ends.values(), (end) => end.leave(clientId), { discard: true }),
      );
    }),
    Effect.flatMap((clientId) => Queue.offer(disconnects, clientId)),
    Effect.forever,
    Effect.forkScoped,
  );

  /** What a plugin says to one connection. What is wrong with all of the plugin is so for its own requests alone. */
  const saying =
    (clientId: number, end: PluginEnd): Say =>
    (response) => {
      if (response._tag === "Defect") {
        const own = opened((open) => open.clientId === clientId && open.end === end);
        own.forEach(([key]) => opens.delete(key));
        return Effect.forEach(own, ([, { request }]) => connection.send(clientId, died(request.id, response.defect)), {
          discard: true,
        });
      }
      if (response._tag !== "Exit") {
        return connection.send(clientId, response);
      }
      const key = keyOf(clientId, response.requestId);
      const open = opens.get(key);
      opens.delete(key);
      const isInterrupted =
        response.exit._tag === "Failure" && response.exit.cause.every(({ _tag }) => _tag === "Interrupt");
      return open === undefined || !isInterrupted
        ? connection.send(clientId, response)
        : Effect.flatMap(endOf(open.plugin), (now) =>
            connection.send(clientId, now === end ? response : stoppedExit(response.requestId)),
          );
    };
  const hand = (open: Open, end: PluginEnd) => {
    const { clientId, plugin, request } = open;
    open.end = end;
    pageOf(clientId).ends.set(plugin, end);
    return end.hear(clientId, request, saying(clientId, end));
  };

  /** Hands a plugin what waits for it, once it runs. */
  const waitFor = Effect.fnUntraced(function* (clientId: number, plugin: PluginId) {
    const waiting = () =>
      opened((open) => open.clientId === clientId && open.plugin === plugin && open.end === undefined);
    for (let [first] = waiting(); first !== undefined; [first] = waiting()) {
      const end = yield* endOf(plugin).pipe(
        Effect.repeat({ while: (found) => found === undefined, schedule: Schedule.spaced(LOOKS) }),
        Effect.timeoutOrElse({ duration: PATIENCE, orElse: () => Effect.undefined }),
      );
      const [key, open] = first;
      if (end === undefined) {
        const all = waiting();
        all.forEach(([one]) => opens.delete(one));
        yield* Effect.forEach(
          all,
          ([, { request }]) => connection.send(clientId, died(request.id, `The plugin ${plugin} does not run`)),
          { discard: true },
        );
      } else if (opens.get(key) === open) {
        yield* hand(open, end);
      }
    }
    pageOf(clientId).waits.delete(plugin);
  });

  const ask = Effect.fnUntraced(function* (open: Open) {
    const { clientId, plugin, request } = open;
    const { waits } = pageOf(clientId);
    opens.set(keyOf(clientId, request.id), open);
    if (waits.has(plugin)) {
      return;
    }
    const end = yield* endOf(plugin);
    if (end !== undefined) {
      return yield* hand(open, end);
    }
    waits.set(plugin, yield* Effect.forkIn(waitFor(clientId, plugin), scope));
  });

  const hear = (clientId: number, message: FromClientEncoded, own: () => Effect.Effect<void>): Effect.Effect<void> => {
    if (message._tag === "Request") {
      const meant = typeof message.tag === "string" ? ofPlugin(message.tag) : undefined;
      if (meant === undefined) {
        return own();
      }
      const { plugin, tag } = meant;
      return Effect.annotateLogs(ask({ clientId, request: { ...message, tag }, plugin, end: undefined }), { plugin });
    }
    if (message._tag !== "Ack" && message._tag !== "Interrupt") {
      return own();
    }
    const key = keyOf(clientId, message.requestId);
    const open = opens.get(key);
    if (open === undefined) {
      return own();
    }
    if (open.end === undefined) {
      // Nobody has begun with it.
      opens.delete(key);
      return Effect.void;
    }
    return open.end.hear(clientId, message, saying(clientId, open.end));
  };

  const run: RpcServer.Protocol["Service"]["run"] = Effect.fn("Protocol.run")((take) =>
    connection.run((clientId, message) => hear(clientId, message, () => take(clientId, message))),
  );

  return RpcServer.Protocol.of({ ...connection, disconnects, run });
});
