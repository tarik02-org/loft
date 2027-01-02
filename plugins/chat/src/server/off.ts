import { PluginId } from "@loft/domain/Plugin";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import * as Effect from "effect/Effect";

import type { ConnectionId } from "../contract/Chat.ts";

/** Whether a person has turned a connection off. Its row is on the page of the plugin that it is called by. */
export const makeIsOff = Effect.fn("makeIsOff")(function* () {
  const { has } = yield* TurnedOff;

  return (id: ConnectionId) => has(id, PluginId.make(id.slice(0, id.indexOf(":"))));
});
