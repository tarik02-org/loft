import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";

import { convertMakers, convertMembers } from "./convert.ts";
import { spansIn } from "./handing.ts";

const ROOT = new URL("../../", import.meta.url).pathname;
const PROJECT = [`${ROOT}tsconfig.json`];
/** They are nowhere but in the compiler. */
const FOLDER = `${ROOT}src/services/made/`;

const EFFECT = 'import * as Effect from "effect/Effect";\n';

const ids = `${FOLDER}Id.ts`;
const ID =
  "export interface Id { readonly id: string }\nexport interface Change { readonly name: string; readonly isOn: boolean }";
const store = `${FOLDER}Store.ts`;
const STORE = `import * as Context from "effect/Context";
${EFFECT}import type { Id as StoredId } from "./Id.ts";
import type { Change, Id } from "./Id.ts";

export class Store extends Context.Service<
  Store,
  {
    readonly all: Effect.Effect<ReadonlyArray<string>>;
    readonly get: (id: Id) => Effect.Effect<string>;
    readonly change: (id: Id, change: Change, by?: string) => Effect.Effect<void>;
    readonly state: (id: Id) => Effect.Effect<"on" | "off">;
    readonly nameOf: (id: Id) => string;
    readonly add: (given: { readonly name: string; readonly more: ReadonlyArray<string> }) => Effect.Effect<Id>;
    readonly same: <A>(value: A) => Effect.Effect<A>;
    readonly old: (id: StoredId) => Effect.Effect<string>;
  }
>()("Store") {}
`;

const inOneLine = (text: string | undefined) => text?.replaceAll(/\s+/g, " ").trim();

const members = (live: string, beside = "") =>
  Effect.gen(function* () {
    const file = `${FOLDER}StoreLive.ts`;
    const done = yield* convertMembers(
      PROJECT,
      [file],
      new Map([
        [ids, ID],
        [store, STORE],
        [file, live],
      ]),
      spansIn([[`${FOLDER}beside.ts`, beside]]),
    );
    return { text: inOneLine(done.texts.get(file)), left: done.left.map(({ what, why }) => `${what}: ${why}`) };
  });

it.live(
  "declares each member before the service, with its comments, types and spans",
  () =>
    Effect.gen(function* () {
      const { text, left } = yield* members(`${EFFECT}
import { Store } from "./Store.ts";

const get = (id: string) => Effect.succeed(id);
const names = new Map<string, string>();

export const makeStore = Effect.fn("makeStore")(function* () {
  const all = yield* Effect.succeed(["a"]);

  // What there is.
  return Store.of({
    all: Effect.succeed(all),
    /** One of them. */
    get: ({ id }) => get(id),
    change: Effect.fn("Store.change")(function* (id, { name }, by) {
      names.set(id.id, by ?? name);
    }),
    state: () => Effect.gen(function* () {
      const isOn = yield* Effect.succeed(true);
      return isOn ? "on" : "off";
    }),
    // Without a word of the store.
    nameOf: (id) => id.id.trim(),
    add: ({ name }) => Effect.succeed({ id: name }),
    same: (value) => Effect.succeed(value),
    old: ({ id }) => get(id),
  });
});
`);

      expect(left).toEqual([]);
      expect(text).toBe(
        inOneLine(`${EFFECT}
import { Store } from "./Store.ts";
import type { Change, Id } from "./Id.ts";

const get = (id: string) => Effect.succeed(id);
const names = new Map<string, string>();

export const makeStore = Effect.fn("makeStore")(function* () {
  const all = yield* Effect.succeed(["a"]);

  const allInStore = Effect.succeed(all);

  /** One of them. */
  const getInStore = Effect.fn("Store.get")(({ id }: Id) => get(id));

  const change = Effect.fn("Store.change")(function* (id: Id, { name }: Change, by?: string) {
    names.set(id.id, by ?? name);
  });

  const state = Effect.fn("Store.state")(function* () {
    const isOn = yield* Effect.succeed(true);
    return isOn ? "on" : "off";
  });

  // Without a word of the store.
  const nameOf = (id: Id) => id.id.trim();
  const add: Store["Service"]["add"] = Effect.fnUntraced(function* ({ name }) { return yield* Effect.succeed({ id: name }); });
  const same: Store["Service"]["same"] = Effect.fnUntraced(function* (value) { return yield* Effect.succeed(value); });
  const old: Store["Service"]["old"] = Effect.fn("Store.old")(({ id }) => get(id));

  // What there is.
  return Store.of({ all: allInStore, get: getInStore, change, state, nameOf, add, same, old });
});
`),
      );
    }),
  60_000,
);

it.live(
  "leaves what might be worked out in another order, and what it has no name for",
  () =>
    Effect.gen(function* () {
      const { text, left } = yield* members(`${EFFECT}
import { Store } from "./Store.ts";

declare const rest: Omit<Store["Service"], "get" | "all" | "nameOf">;
declare const query: () => Effect.Effect<ReadonlyArray<string>>;

export const store = Store.of({
  ...rest,
  all: query(),
  get: (id) => { const { id: one } = id; return Effect.succeed(one); },
  nameOf() { return "a"; },
});
`);

      expect(text).toContain(
        'const get = (id: Id) => { const { id: one } = id; return Effect.succeed(one); }; export const store = Store.of({ ...rest, all: query(), get, nameOf() { return "a"; } });',
      );
      expect(left).toEqual([
        "Store.of, …rest: Name what is spread.",
        "Store.all: Something before it may have to be worked out first.",
        "Store.get: It answers with an effect, and is no `Effect.fn`.",
        "Store.of: Only `key: value` is moved.",
      ]);
    }),
  60_000,
);

it.live(
  "gives no span to what only hands on to something that has one",
  () =>
    Effect.gen(function* () {
      const { text, left } = yield* members(
        `${EFFECT}
import { Store } from "./Store.ts";

declare const inner: Store["Service"];
declare const more: (id: string) => Effect.Effect<string>;
declare const rest: Omit<Store["Service"], "get" | "change" | "state" | "add" | "old" | "same">;
const { all, nameOf } = rest;
const write = Effect.fn("write")((id: string) => Effect.log(id));
const told = Effect.fnUntraced(function* () { return yield* Effect.succeed("on" as const); });
const read = Effect.fn("Store.old")((id: string) => Effect.succeed(id));

export const store = Store.of({
  all, nameOf,
  add: ({ name }) => Effect.sync(() => ({ id: name })),
  old: ({ id }) => read(id).pipe(Effect.orDie),
  same: (value) => Effect.as(more("a"), value),
  get: (id) => inner.get(id),
  change: ({ id }) => Effect.asVoid(write(id)),
  state: () => told(),
});
`,
        `export const same = Effect.fn("Store.same")(function* () {});
const read = Effect.fn("Store.old")(function* () {});`,
      );

      expect(left).toEqual([]);
      expect(text).toContain("const get = Effect.fnUntraced(function* (id: Id) { return yield* inner.get(id); });");
      expect(text).toContain(
        "const change = Effect.fnUntraced(function* ({ id }: Id) { return yield* Effect.asVoid(write(id)); });",
      );
      expect(text).toContain('const state = Effect.fn("Store.state")(() => told());');
      // What is only in memory, and one whose work has the same name already.
      expect(text).toContain(
        "Effect.fnUntraced(function* ({ name }) { return yield* Effect.sync(() => ({ id: name })); });",
      );
      expect(text).toContain("Effect.fnUntraced(function* ({ id }) { return yield* read(id).pipe(Effect.orDie); });");
      expect(text).toContain('Effect.fnUntraced(function* (value) { return yield* Effect.as(more("a"), value); });');
    }),
  60_000,
);

it.live(
  "leaves a member that has a span of its own",
  () =>
    Effect.gen(function* () {
      const { text, left } = yield* members(`${EFFECT}
import { Store } from "./Store.ts";

declare const rest: Omit<Store["Service"], "get">;
const { all, change, state, nameOf, add, same, old } = rest;

export const store = Store.of({
  all, change, state, nameOf, add, same, old,
  get: ({ id }) => Effect.succeed(id).pipe(Effect.withSpan("Store.get")),
});
`);

      expect(text).toContain('const get = ({ id }: Id) => Effect.succeed(id).pipe(Effect.withSpan("Store.get"));');
      expect(left).toEqual(["Store.get: It answers with an effect, and is no `Effect.fn`."]);
    }),
  60_000,
);

it.live(
  "calls makers that were functions before, where a file still takes them for effects",
  () =>
    Effect.gen(function* () {
      const makers = `${FOLDER}makers.ts`;
      const file = `${FOLDER}user.ts`;
      const texts = new Map([
        [
          makers,
          `${EFFECT}
export const makeOne = Effect.fn("makeOne")(function* () { return yield* Effect.succeed(1); });
export const makeTwo = Effect.fn("makeTwo")(function* (by: number) { return yield* Effect.succeed(by); });
`,
        ],
        [
          file,
          `${EFFECT}
import * as Layer from "effect/Layer";
import { makeOne, makeTwo } from "./makers.ts";
export const all = Effect.gen(function* () {
  const one = yield* makeOne;
  return [one, yield* makeOne(), yield* makeOne.pipe(Effect.orDie), yield* makeTwo(2)];
});
export const layer = Layer.effectDiscard(makeOne);
export const handed = [makeOne, makeTwo];
`,
        ],
      ]);
      const done = yield* convertMakers(PROJECT, [file], texts, texts);

      expect(inOneLine(done.texts.get(file))).toBe(
        inOneLine(`${EFFECT}
import * as Layer from "effect/Layer";
import { makeOne, makeTwo } from "./makers.ts";
export const all = Effect.gen(function* () {
  const one = yield* makeOne();
  return [one, yield* makeOne(), yield* makeOne().pipe(Effect.orDie), yield* makeTwo(2)];
});
export const layer = Layer.effectDiscard(makeOne());
export const handed = [makeOne, makeTwo];
`),
      );
    }),
  60_000,
);

it.live(
  "makes functions of makers, and calls them wherever they are named",
  () =>
    Effect.gen(function* () {
      const file = `${FOLDER}makers.ts`;
      const handed = `${FOLDER}handed.ts`;
      const user = `${FOLDER}user.ts`;
      const texts = new Map([
        [
          file,
          `${EFFECT}
export const makeOne = Effect.gen(function* () { return yield* Effect.succeed(1); }).pipe(Effect.orDie, Effect.uninterruptible);
// Kept.
export const makeTwo = Effect.map(makeOne, (one) =>
  // And this.
  one + 1);
export const makeThree = Effect.map(makeTwo, (two) => { const three = two + 1; return { three }; });
export const makeFour = (four: number) => Effect.gen(function* () { return four + (yield* makeOne); });
export const makeFive = Effect.all([makeOne, makeTwo]);
export type Three = Effect.Success<typeof makeThree>;
const makeSix: Effect.Effect<number> = Effect.succeed(6);
export const six = makeSix;
`,
        ],
        [handed, 'export { makeOne } from "./makers.ts";'],
        [
          user,
          `${EFFECT}
import { makeOne } from "./handed.ts";
import * as Makers from "./makers.ts";
export const all = { makeOne, three: Makers.makeThree, four: Makers.makeFour(4) };
export const other = (makeTwo: number) => makeTwo;
`,
        ],
      ]);
      const done = yield* convertMakers(PROJECT, [file], texts, texts);

      expect(done.left.map(({ what }) => what)).toEqual(["makeSix"]);
      expect(inOneLine(done.texts.get(file))).toBe(
        inOneLine(`${EFFECT}
export const makeOne = Effect.fn("makeOne")(function* () { return yield* Effect.succeed(1); }, Effect.orDie, Effect.uninterruptible);
// Kept.
export const makeTwo = Effect.fn("makeTwo")(function* () {
  const one = yield* makeOne();
  // And this.
  return one + 1;
});
export const makeThree = Effect.fn("makeThree")(function* () { const two = yield* makeTwo(); const three = two + 1; return { three }; });
export const makeFour = Effect.fn("makeFour")(function* (four: number) { return four + (yield* makeOne()); });
export const makeFive = Effect.fn("makeFive")(() => Effect.all([makeOne(), makeTwo()]));
export type Three = Effect.Success<ReturnType<typeof makeThree>>;
const makeSix: Effect.Effect<number> = Effect.succeed(6);
export const six = makeSix;
`),
      );
      expect(done.texts.get(handed)).toBe(texts.get(handed));
      expect(inOneLine(done.texts.get(user))).toContain(
        "{ makeOne: makeOne(), three: Makers.makeThree(), four: Makers.makeFour(4) }; export const other = (makeTwo: number) => makeTwo;",
      );
    }),
  60_000,
);
