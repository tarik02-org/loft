import { makersByFnBut } from "./makersByFn.ts";
import { holds } from "./testing/holds.ts";

const OLDER = "packages/server/src/older/a.ts";

holds("makers-by-fn", makersByFnBut(new Set([OLDER])), {
  taken: [
    ["packages/server/src/a.ts", 'export const makeStore = Effect.fn("makeStore")(function* () { return 1; });'],
    ["packages/server/src/a.ts", "const makeStore = Effect.fnUntraced(function* () { return 1; });"],
    // What makes no effect is a function like any other.
    ["packages/server/src/a.ts", "const makeBoard = () => ({ news: 0 });"],
    ["packages/server/src/a.ts", "const makeId = () => Effect.runSync(id);"],
    ["packages/server/src/a.ts", "const makeClient = clientOf(Rpcs);"],
    ["packages/server/src/a.ts", "const makeLayer = Effect.gen(function* () { return 1; }).pipe(Layer.unwrap);"],
    ["packages/server/src/a.ts", "const maker = Effect.gen(function* () { return 1; });"],
    ["packages/server/src/a.test.ts", "const makeStore = Effect.gen(function* () { return 1; });"],
    ["packages/server/src/StoreTest.ts", "export const makeStoreTest = Effect.sync(() => new Map());"],
    [OLDER, "const makeStore = Effect.gen(function* () { return 1; });"],
  ],
  refused: [
    ["packages/server/src/a.ts", "export const makeStore = Effect.gen(function* () { return 1; });"],
    ["packages/server/src/a.ts", "const makeStore = Effect.map(SqlClient.SqlClient, (sql) => ({ sql }));"],
    ["packages/server/src/a.ts", "const makeStore = Effect.gen(function* () { return 1; }).pipe(scoped);"],
    ["packages/server/src/a.ts", "const makeStore = Effect.gen(function* () { return 1; }).pipe(Effect.orDie);"],
    ["packages/server/src/a.ts", "const makeStore = SqlClient.SqlClient.pipe(Effect.map((sql) => ({ sql })));"],
    ["packages/server/src/a.ts", "const make = (id: string) => Effect.map(Store, (store) => store.get(id));"],
    ["packages/server/src/a.ts", "const makeStore = (id: string) => { const a = id; return Effect.succeed(a); };"],
    ["packages/server/src/a.ts", "export function makeStore() { return Effect.gen(function* () { return 1; }); }"],
    // Nothing is left to mend in it, so it is of the list no more.
    [OLDER, 'const makeStore = Effect.fn("makeStore")(function* () { return 1; });'],
  ],
});
