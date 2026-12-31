import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import * as Effect from "effect/Effect";

const FIRST = 4400;
const LAST = 4420;

/** Whether nobody listens there on this computer. */
export const isFree = (port: number) =>
  Effect.isSuccess(Effect.scoped(NodeSocketServer.make({ host: "127.0.0.1", port })));

/** The first that nobody has, from Loft's own on. */
export const freePort = Effect.gen(function* () {
  for (let port = FIRST; port <= LAST; port += 1) {
    if (yield* isFree(port)) {
      return port;
    }
  }
  return undefined;
});
