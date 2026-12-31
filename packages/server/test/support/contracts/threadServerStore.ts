import { CallId } from "@loft/domain/CallId";
import { CredentialRef } from "@loft/domain/Credential";
import { atAddress, McpServerName } from "@loft/domain/McpServer";
import type { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { ThreadServerStore } from "../../../src/mcp/ThreadServerStore.ts";
import type { ThreadServer } from "../../../src/mcp/ThreadServerStore.ts";
import { SEEN } from "./mcpStores.ts";

/** Threads that are there. */
export class ServersGround extends Context.Service<ServersGround, { readonly thread: Effect.Effect<ThreadId> }>()(
  "@loft/server/test/ServersGround",
) {}

export const connectedIn = (threadId: ThreadId, name: string, more: Partial<ThreadServer> = {}): ThreadServer => ({
  threadId,
  name: McpServerName.make(name),
  at: atAddress(`https://${name}.example/mcp`),
  credential: null,
  callId: CallId.make("first"),
  seen: null,
  ...more,
});

/** What a store of servers that agents have connected promises, wherever it keeps them. */
export const threadServerStoreContract = <E>(where: Layer.Layer<ThreadServerStore | ServersGround, E>) => {
  layer(where)("a store of servers that agents have connected", (it) => {
    it.effect("has those of a thread by their names, each as it was connected last", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ThreadServerStore, yield* ServersGround];
        const [one, other] = [yield* ground.thread, yield* ground.thread];
        const [wells, tides] = [
          connectedIn(one, "wells"),
          connectedIn(one, "tides", { credential: CredentialRef.make("loft/tides"), seen: SEEN }),
        ];
        yield* store.put(wells);
        yield* store.put(tides);
        yield* store.put(connectedIn(other, "tides"));
        const both = yield* store.ofThread(one);
        const again = connectedIn(one, "tides", { callId: CallId.make("second") });
        yield* store.put(again);
        yield* store.remove(one, wells.name);
        expect(both).toEqual([tides, wells]);
        expect(yield* store.ofThread(one)).toEqual([again]);
        expect(yield* store.ofThread(other)).toHaveLength(1);
      }),
    );

    it.effect("takes what a server says only for as long as nobody has connected it anew", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* ThreadServerStore, yield* ServersGround];
        const threadId = yield* ground.thread;
        const server = connectedIn(threadId, "tides");
        yield* store.put(server);
        yield* store.see(server, SEEN);
        const seen = yield* store.ofThread(threadId);
        const again = { ...server, callId: CallId.make("second") };
        yield* store.put(again);
        yield* store.see(server, SEEN);
        expect(seen).toEqual([{ ...server, seen: SEEN }]);
        expect(yield* store.ofThread(threadId)).toEqual([again]);
      }),
    );
  });
};
