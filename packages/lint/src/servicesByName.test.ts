import { servicesByName } from "./servicesByName.ts";
import { holds } from "./testing/holds.ts";

const STORE = 'import { Store } from "./Store.ts"; ';

holds("services-by-name", servicesByName, {
  taken: [
    [
      "packages/server/src/a.ts",
      `${STORE}const change = Effect.fn("Store.change")(function* () {}); Store.of({ change, forget: change });`,
    ],
    ["packages/server/src/a.ts", `${STORE}const change = Effect.fnUntraced(function* () {}); Store.of({ change });`],
    // No effect, and one that only its types tell.
    ["packages/server/src/a.ts", `${STORE}const nameOf = (id: string) => id.trim(); Store.of({ nameOf });`],
    ["packages/server/src/a.ts", `${STORE}const list = (id: string) => listed(id); Store.of({ list });`],
    // These have an `of` too: groups of RPC, entities of a cluster, modules and other values.
    ["packages/server/src/a.ts", 'import { ThreadRpcs } from "./a.ts"; ThreadRpcs.of({ "threads.list": () => all });'],
    ["packages/server/src/a.ts", 'const Thread = Entity.make("Thread", []); Thread.of({ wake: () => Effect.void });'],
    [
      "packages/server/src/a.ts",
      'import * as JsonText from "@loft/utils/JsonText"; JsonText.of({ size: all.length });',
    ],
    ["packages/server/src/a.ts", "marks.of({ threadId: thread.id });"],
    // What wraps a service of a library hands on the rest of it, also what a later version adds.
    ["packages/server/src/a.ts", "RpcServer.Protocol.of({ ...connection, run });"],
    ["packages/server/src/a.test.ts", `${STORE}Store.of({ change: () => Effect.void });`],
    ["packages/server/src/StoreTest.ts", `${STORE}Store.of({ change: () => Effect.void });`],
  ],
  refused: [
    ["packages/server/src/a.ts", `${STORE}Store.of({ change: () => Effect.void });`],
    ["packages/server/src/a.ts", `${STORE}Store.of({ change: Effect.fn("Store.change")(function* () {}) });`],
    ["packages/server/src/a.ts", `${STORE}Store.of({ change() {}, get now() { return 1; }, count: count(1) });`],
    ["packages/server/src/a.ts", "ChatInteraction.Handler.of({ command: () => Effect.void });"],
    ["packages/server/src/a.ts", "RpcServer.Protocol.of({ ...connection, run() {} });"],
    ["packages/server/src/a.ts", `${STORE}Store.of({ open: requests.open });`],
    ["packages/server/src/a.ts", `${STORE}Store.of({ ...more });`],
    [
      "packages/server/src/a.ts",
      'class Store extends Context.Service<Store, Shape>()("Store") {} Store.of({ all: query() });',
    ],
    ["packages/server/src/a.ts", `${STORE}const list = (id: string) => Effect.map(all, idsOf); Store.of({ list });`],
    [
      "packages/server/src/a.ts",
      `${STORE}const list = (id: string) => listed(id).pipe(Effect.map(idsOf)); Store.of({ all: list });`,
    ],
    ["packages/server/src/a.ts", `${STORE}function list() { return Effect.succeed(1); } Store.of({ list });`],
  ],
});
