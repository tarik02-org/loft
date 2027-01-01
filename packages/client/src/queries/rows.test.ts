import { waitForSome, waitUntil } from "@loft/domain/testing/waiting";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";

import { KEYS } from "#/connection/keys.ts";
import { makeRows } from "#/queries/rows.ts";

interface Row {
  readonly id: string;
  readonly title: string;
}
const row = (id: string, title = id): Row => ({ id, title });

/** A question to the server that is answered when the test says so, with what the server had as it came. */
interface Question {
  readonly ids: ReadonlyArray<string> | "all";
  readonly answer: () => void;
  readonly fail: () => void;
}

/** A page that looks at a list of a server, whose rows the test changes. */
const makePage = (order?: (one: Row, other: Row) => number) => {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const server = new Map<string, Row>();
  /** What the server has and does not list. */
  const unlisted = new Set<string>();
  const questions: Array<Question> = [];
  const ask = (ids: Question["ids"]) =>
    new Promise<ReadonlyArray<Row>>((resolve, reject) => {
      const rows = [...server.values()].filter(({ id }) => (ids === "all" ? !unlisted.has(id) : ids.includes(id)));
      questions.push({ ids, answer: () => resolve(rows), fail: () => reject(new Error("The server does not answer")) });
    });
  const { read, readList, retain } = makeRows<Row>({
    cache,
    queryKey: KEYS.threads,
    some: ask,
    ...(order === undefined ? {} : { order }),
  });
  const look = () =>
    new QueryObserver(cache, {
      queryKey: KEYS.threads,
      queryFn: () => (order === undefined ? ask("all") : readList(() => ask("all"))),
      staleTime: Infinity,
    }).subscribe(() => undefined);
  return {
    server,
    unlisted,
    retain,
    read,
    look,
    /** As the server says that all of the list may have changed. */
    readAll: () => cache.invalidateQueries({ queryKey: KEYS.threads }),
    isListening: () => cache.getQueryCache().hasListeners(),
    shown: () => cache.getQueryData<ReadonlyArray<Row>>(KEYS.threads),
    put: (...rows: ReadonlyArray<Row>) => rows.forEach((one) => server.set(one.id, one)),
    asked: () => questions.map(({ ids }) => ids),
    question: (count: number) => Effect.sync(() => questions[count - 1]).pipe(waitForSome(`question ${count}`)),
  };
};
type Page = ReturnType<typeof makePage>;
/** One that has its list. */
const openPage = Effect.fnUntraced(function* (...rows: ReadonlyArray<Row>) {
  const page = makePage();
  page.put(...rows);
  page.look();
  (yield* page.question(1)).answer();
  yield* shows(page, rows);
  return page;
});
const shows = (page: Page, rows: ReadonlyArray<Row>) =>
  Effect.sync(page.shown).pipe(
    waitUntil(`the list ${JSON.stringify(rows)}`, (shown) => JSON.stringify(shown) === JSON.stringify(rows)),
  );

it.live("puts rows that changed in their places, new ones at the end, and takes those away that are gone", () =>
  Effect.gen(function* () {
    const page = yield* openPage(row("a"), row("b"), row("c"));
    const [first] = page.shown() ?? [];
    page.put(row("b", "changed"), row("d"));
    page.server.delete("c");
    const read = page.read(["b", "c", "d"]);
    (yield* page.question(2)).answer();
    yield* Effect.promise(() => read);
    expect(page.shown()).toEqual([row("a"), row("b", "changed"), row("d")]);
    // What did not change is the same thing, so nobody draws it anew.
    expect(page.shown()?.[0]).toBe(first);
    expect(page.asked()).toEqual(["all", ["b", "c", "d"]]);
  }),
);

it.live("loses no change that is told while the first list is on its way", () =>
  Effect.gen(function* () {
    const page = makePage();
    page.put(row("a"));
    page.look();
    const first = yield* page.question(1);
    // The answer that is on its way does not have these.
    page.put(row("a", "changed"), row("b"));
    const read = page.read(["a"]);
    const other = page.read(["b"]);
    first.answer();
    const second = yield* page.question(2);
    second.answer();
    yield* Effect.promise(() => Promise.all([read, other]));
    expect(page.shown()).toEqual([row("a", "changed"), row("b")]);
    expect(page.asked()).toEqual(["all", ["a", "b"]]);
  }),
);

it.live("does not undo with a late answer what the whole list brought since", () =>
  Effect.gen(function* () {
    const page = yield* openPage(row("a"));
    page.put(row("a", "second"));
    const read = page.read(["a"]);
    const late = yield* page.question(2);
    // As after a lost connection, when all is read again.
    page.put(row("a", "third"));
    const all = page.readAll();
    const whole = yield* page.question(3);
    late.answer();
    whole.answer();
    yield* Effect.promise(() => all);
    // It is asked once more, as nobody knows which of the two was newer.
    (yield* page.question(4)).answer();
    yield* Effect.promise(() => read);
    expect(page.shown()).toEqual([row("a", "third")]);
  }),
);

it.live("does not undo with a late answer a list that was asked for and came meanwhile", () =>
  Effect.gen(function* () {
    const page = yield* openPage(row("a"), row("gone"));
    page.put(row("a", "second"));
    const read = page.read(["a", "gone"]);
    const late = yield* page.question(2);
    page.put(row("a", "third"));
    page.server.delete("gone");
    const all = page.readAll();
    (yield* page.question(3)).answer();
    yield* Effect.promise(() => all);
    late.answer();
    (yield* page.question(4)).answer();
    yield* Effect.promise(() => read);
    expect(page.shown()).toEqual([row("a", "third")]);
  }),
);

it.live("listens to nothing any more once rows are read", () =>
  Effect.gen(function* () {
    const page = yield* openPage(row("a"));
    const read = page.read(["a"]);
    (yield* page.question(2)).answer();
    yield* Effect.promise(() => read);
    expect(page.isListening()).toBe(false);
  }),
);

it.live("reads the whole list where rows cannot be read", () =>
  Effect.gen(function* () {
    const page = yield* openPage(row("a"));
    page.put(row("a", "changed"));
    const read = page.read(["a"]);
    (yield* page.question(2)).fail();
    (yield* page.question(3)).answer();
    yield* Effect.promise(() => read);
    expect(page.asked()).toEqual(["all", ["a"], "all"]);
    expect(page.shown()).toEqual([row("a", "changed")]);
  }),
);

it.live("does not make a list look right that has to be read as a whole", () =>
  Effect.gen(function* () {
    const page = makePage();
    page.put(row("a"));
    const leave = page.look();
    (yield* page.question(1)).answer();
    yield* shows(page, [row("a")]);
    // Nobody looks at it as it is told of, so it is read once somebody does.
    leave();
    yield* Effect.promise(() => page.readAll());
    page.put(row("a", "changed"), row("b"));
    yield* Effect.promise(() => page.read(["a"]));
    expect(page.asked()).toEqual(["all"]);
    page.look();
    (yield* page.question(2)).answer();
    yield* shows(page, [row("a", "changed"), row("b")]);
  }),
);

const byId = (one: Row, other: Row) => (one.id < other.id ? -1 : 1);

it.live("puts a row that the server does not list at its place once it is read, and has it beside the next list", () =>
  Effect.gen(function* () {
    const page = makePage(byId);
    page.put(row("a"), row("b"), row("c"));
    page.unlisted.add("b");
    page.look();
    (yield* page.question(1)).answer();
    yield* shows(page, [row("a"), row("c")]);
    page.retain(["b"]);
    const read = page.read(["b"]);
    (yield* page.question(2)).answer();
    yield* Effect.promise(() => read);
    expect(page.shown()).toEqual([row("a"), row("b"), row("c")]);

    // As after a lost connection.
    page.put(row("b", "changed"), row("d"));
    const all = page.readAll();
    (yield* page.question(3)).answer();
    (yield* page.question(4)).answer();
    yield* Effect.promise(() => all);
    expect(page.asked().slice(2)).toEqual(["all", ["b"]]);
    expect(page.shown()).toEqual([row("a"), row("b", "changed"), row("c"), row("d")]);
  }),
);

it.live("has no row any more that the server neither lists nor knows", () =>
  Effect.gen(function* () {
    const page = makePage(byId);
    page.put(row("a"), row("b"));
    page.look();
    (yield* page.question(1)).answer();
    yield* shows(page, [row("a"), row("b")]);
    page.retain(["b"]);
    page.server.delete("b");
    const all = page.readAll();
    (yield* page.question(2)).answer();
    (yield* page.question(3)).answer();
    yield* Effect.promise(() => all);
    expect(page.shown()).toEqual([row("a")]);
  }),
);

it.live("reads only the requested rows outside successive windows", () =>
  Effect.gen(function* () {
    const page = makePage(byId);
    page.put(row("a"), row("b"));
    page.look();
    (yield* page.question(1)).answer();
    yield* shows(page, [row("a"), row("b")]);
    page.retain(["a"]);
    page.unlisted.add("a");

    for (const [index, id] of ["c", "d"].entries()) {
      page.unlisted.add(index === 0 ? "b" : "c");
      page.put(row(id));
      const all = page.readAll();
      (yield* page.question(2 + 2 * index)).answer();
      const outside = yield* page.question(3 + 2 * index);
      outside.answer();
      yield* Effect.promise(() => all);
      expect(outside.ids).toEqual(["a"]);
      expect(page.shown()).toEqual([row("a"), row(id)]);
    }
  }),
);

it.live("keeps a row requested while refreshing others after a reconnect", () =>
  Effect.gen(function* () {
    const page = makePage(byId);
    page.put(row("a"), row("b"));
    page.look();
    (yield* page.question(1)).answer();
    yield* shows(page, [row("a"), row("b")]);
    page.retain(["a"]);
    page.unlisted.add("a");
    page.unlisted.add("b");

    const all = page.readAll();
    (yield* page.question(2)).answer();
    const first = yield* page.question(3);
    page.retain(["b"]);
    page.put(row("b", "changed"));
    first.answer();
    const next = yield* page.question(4);
    expect(next.ids).toEqual(["b"]);
    next.answer();
    yield* Effect.promise(() => all);
    expect(page.shown()).toEqual([row("a"), row("b", "changed")]);
  }),
);
