import { PluginId } from "@loft/domain/Plugin";
import { pluginLine } from "@loft/domain/pluginLine";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Rpc from "effect/rpc/Rpc";
import * as RpcClient from "effect/rpc/RpcClient";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";

const over = <Rpcs extends Rpc.Any>(group: RpcGroup.RpcGroup<Rpcs>, protocol: RpcClient.Protocol["Service"]) =>
  RpcClient.make(group).pipe(Effect.provideService(RpcClient.Protocol, protocol));

/** The one connection of a page, over which it asks Loft and each plugin. It ends with the scope. */
export const openPage = Effect.fnUntraced(function* (
  address: string,
  headers: Readonly<Record<string, string>> = {},
  options: Parameters<typeof RpcClient.makeProtocolSocket>[0] = {},
) {
  let connections = 0;
  const Connector = Layer.succeed(Socket.WebSocketConstructor, (url) => {
    connections += 1;
    return new WebSocket(url, { headers });
  });
  const connection = yield* RpcClient.makeProtocolSocket(options).pipe(
    Effect.provide(Layer.merge(Layer.provide(Socket.layerWebSocket(address), Connector), RpcSerialization.layerJson)),
  );
  return {
    loft: <Rpcs extends Rpc.Any>(group: RpcGroup.RpcGroup<Rpcs>) => over(group, connection),
    plugin: <Rpcs extends Rpc.Any>(id: string, group: RpcGroup.RpcGroup<Rpcs>) =>
      over(group, pluginLine(connection, PluginId.make(id))),
    /** How many were made so far. */
    connections: () => connections,
  };
});

/** A plugin of a server that is just started, asked over a connection for this alone. */
export const askPlugin = <Rpcs extends Rpc.Any>(
  host: string,
  headers: Readonly<Record<string, string>>,
  id: string,
  group: RpcGroup.RpcGroup<Rpcs>,
) => Effect.flatMap(openPage(`ws://${host}/api/rpc`, headers), (page) => page.plugin(id, group));
