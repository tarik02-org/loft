import { NotFound } from "@loft/domain/error";
import { markOf, MAX_VIEW } from "@loft/domain/View";
import type { SaveViewValue, ViewNews, ViewValue } from "@loft/domain/View";
import * as Effect from "effect/Effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { makeViewStore } from "#/views/viewStore.ts";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const at = (key: string, tab = "t") => ({ tab, key });
const value = (key: string, json: string | null, tab = "t"): ViewValue => ({ tab, key, value: json });

/** Numbers as the server gives them: what it says later has a higher one. */
const makeNumbers = () => {
  let last = 0;
  return () => {
    last += 1;
    return last;
  };
};

/** A server that notes what is saved, and says what it is told to. */
const setUp = (first: ReadonlyArray<ViewValue> = [], before: ReadonlyArray<SaveViewValue> = []) => {
  const saved: Array<ReadonlyArray<SaveViewValue>> = [];
  /** Whether each was sent as one that has to outlive the page. */
  const last: Array<boolean> = [];
  let kept = [...before];
  const state = {
    problem: undefined as { readonly _tag: string } | undefined,
    /** Whether what is sent last arrives though the page is gone. */
    outlives: true,
    answers: true,
    /** What it has otherwise than what is saved next. */
    changed: new Array<ViewValue>(),
    idle: 0,
    ready: 0,
    drawnFirst: undefined as unknown,
  };
  const next = makeNumbers();
  const page: { hear?: (news: ViewNews, isOfDevice?: boolean) => void; readAt?: number | undefined } = {};
  /** For each time that it was opened, whether it said that it knows more than this device. */
  const known: Array<boolean> = [];
  const store = makeViewStore(
    null,
    {
      watch: (_owner, onNews, isKnown) => {
        known.push(isKnown);
        page.hear = onNews;
        return () => undefined;
      },
      save: (_owner, values, isLast) =>
        Effect.suspend(() => {
          if (state.problem !== undefined) {
            return Effect.fail(state.problem);
          }
          if (!state.answers) {
            return Effect.never;
          }
          saved.push(values);
          last.push(isLast);
          return Effect.succeed({ at: next(), otherwise: state.changed.splice(0) });
        }),
      outlives: () => state.outlives,
      keep: (_owner, values) => {
        kept = [...values];
      },
      takeKept: () => kept.splice(0),
    },
    () => {
      state.idle += 1;
    },
  );
  /** Reads all there is. That is told with the next `tell(true, …)`, whatever comes in between. */
  const ask = () => {
    page.readAt = next();
  };
  const tell = (isAll: boolean, ...values: ReadonlyArray<ViewValue>) => {
    const said = (isAll ? page.readAt : undefined) ?? next();
    page.readAt = isAll ? undefined : page.readAt;
    page.hear?.({ isAll, at: said, values });
  };
  /** Says what this device has, to whoever has opened it last. */
  const tellOfDevice = (...values: ReadonlyArray<ViewValue>) => page.hear?.({ isAll: true, at: 0, values }, true);
  const open = () => {
    const close = store.open(() => {
      state.ready += 1;
      state.drawnFirst = store.shown(at("draft"));
    });
    tell(true, ...first);
    return close;
  };
  return { store, saved, last, state, tell, tellOfDevice, known, open, ask, kept: () => kept };
};

it("saves what changed in one request a moment after the last change", async () => {
  const { store, saved, open } = setUp();
  open();
  for (let step = 0; step < 20; step += 1) {
    store.set(at("scroll"), step);
    await vi.advanceTimersByTimeAsync(100);
  }
  store.set(at("open"), ["a"]);
  store.set(at("gone"), undefined);
  expect(saved).toEqual([]);
  await vi.advanceTimersByTimeAsync(1500);
  expect(saved).toEqual([[value("scroll", "19"), value("open", '["a"]'), value("gone", null)]]);
});

it("tells all who have it open what one of them hears, and whoever opens it later", () => {
  const { store, tell } = setUp();
  const told: Array<string> = [];
  const openAs = (name: string) =>
    store.open(
      () => told.push(`${name} is ready`),
      () => told.push(`${name} has all`),
    );
  const closeFirst = openAs("first");
  const closeSecond = openAs("second");
  expect(told).toEqual([]);
  tell(true, value("open", '"there"'));
  expect(told).toEqual(["first is ready", "first has all", "second is ready", "second has all"]);
  told.length = 0;
  const closeThird = openAs("third");
  expect(told).toEqual(["third is ready", "third has all"]);
  // With nobody left who hears of changes, it may have become another one since.
  closeFirst();
  closeSecond();
  closeThird();
  told.length = 0;
  openAs("fourth");
  expect(told).toEqual([]);
});

it("goes on with what this device has where another one has heard of that, and waits for all", () => {
  const { store, tell, tellOfDevice } = setUp();
  const told: Array<string> = [];
  store.open(() => undefined);
  tellOfDevice(value("open", '"there"'));
  store.open(
    () => told.push("ready"),
    () => told.push("has all"),
  );
  expect(told).toEqual(["ready"]);
  tell(true, value("open", '"there"'));
  expect(told).toEqual(["ready", "has all"]);
});

it("saves now and then while something goes on changing", async () => {
  const { store, saved, open } = setUp();
  open();
  for (let step = 0; step < 200; step += 1) {
    store.set(at("scroll"), step);
    await vi.advanceTimersByTimeAsync(100);
  }
  // Twenty seconds of scrolling, two hundred events.
  expect(saved.length).toBeGreaterThanOrEqual(2);
  expect(saved.length).toBeLessThanOrEqual(4);
});

it("saves at once when the page goes away, by a request that outlives it", async () => {
  const { store, saved, last, open } = setUp();
  open();
  store.set(at("scroll"), 1);
  // It waits by now for more to change.
  await vi.advanceTimersByTimeAsync(100);
  store.flush();
  expect(saved).toEqual([[value("scroll", "1")]]);
  expect(last).toEqual([true]);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(saved).toHaveLength(1);
});

it("takes nothing for a wish to forget what the device has kept and nobody can read", async () => {
  const { store, saved, open } = setUp([value("open", '"there"')], [value("open", '"the')]);
  open();
  expect(store.shown(at("open"))).toBe("there");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(saved).toEqual([]);
});

it("keeps on the device what may not arrive as the page goes, until the server has it", async () => {
  const { store, saved, state, open, kept } = setUp();
  open();
  store.set(at("draft"), "short");
  state.answers = false;
  store.flush();
  expect(kept()).toEqual([]);

  state.outlives = false;
  store.set(at("draft"), "long");
  store.flush();
  // Nobody has answered, and the page may be gone by now.
  expect(kept()).toEqual([value("draft", '"long"')]);

  const other = setUp();
  other.open();
  other.state.outlives = false;
  other.store.set(at("draft"), "long");
  other.store.flush();
  await vi.advanceTimersByTimeAsync(1000);
  expect(other.saved).toEqual([[value("draft", '"long"')]]);
  expect(other.kept()).toEqual([]);
  expect(saved).toEqual([]);
});

it("tries again while the server is away, with the latest", async () => {
  const { store, saved, state, open } = setUp();
  open();
  state.problem = { _tag: "RpcClientError" };
  store.set(at("a"), 1);
  store.set(at("b"), 1);
  await vi.advanceTimersByTimeAsync(3000);
  store.set(at("a"), 2);
  state.problem = undefined;
  await vi.advanceTimersByTimeAsync(10_000);
  expect(saved.flat().toSorted((one, other) => one.key.localeCompare(other.key))).toEqual([
    value("a", "2"),
    value("b", "1"),
  ]);
});

it("keeps on the device what the server cannot be given, until it can", async () => {
  const { store, state, open, kept } = setUp();
  open();
  store.set(at("a"), "saved");
  await vi.advanceTimersByTimeAsync(3000);
  expect(kept()).toEqual([]);
  state.problem = { _tag: "RpcClientError" };
  store.set(at("draft"), "Hello");
  await vi.advanceTimersByTimeAsync(3000);
  expect(kept()).toEqual([value("draft", '"Hello"')]);
  // Closed a moment after the last letter.
  store.set(at("draft"), "Hello there");
  store.flush();
  expect(kept()).toEqual([value("draft", '"Hello there"')]);
  state.problem = undefined;
  await vi.advanceTimersByTimeAsync(10_000);
  expect(kept()).toEqual([]);
});

it("goes on with what a page before it could not save", async () => {
  const { saved, state, open, kept } = setUp([value("draft", '"Old"')], [value("draft", '"Hello there"')]);
  open();
  expect(state.drawnFirst).toBe("Hello there");
  // It would be lost with this page otherwise.
  expect(kept()).toEqual([value("draft", '"Hello there"')]);
  await vi.advanceTimersByTimeAsync(3000);
  expect(saved.flat()).toEqual([value("draft", '"Hello there"')]);
  expect(kept()).toEqual([]);
});

it("does not lose what it cannot send as the page is hidden", async () => {
  const { store, saved, state, open } = setUp();
  open();
  state.problem = { _tag: "RpcClientError" };
  store.set(at("a"), 1);
  store.flush();
  state.problem = undefined;
  await vi.advanceTimersByTimeAsync(10_000);
  expect(saved).toEqual([[value("a", "1")]]);
});

it("lets go of what belongs to a project that is gone, and of what is too large", async () => {
  const { store, saved, state, open } = setUp();
  open();
  state.problem = new NotFound({ entity: "Project", id: "w" });
  store.set(at("a"), 1);
  await vi.advanceTimersByTimeAsync(3000);
  state.problem = undefined;
  await vi.advanceTimersByTimeAsync(10_000);
  store.set(at("large"), "x".repeat(MAX_VIEW));
  await vi.advanceTimersByTimeAsync(10_000);
  expect(saved).toEqual([]);
  expect(store.latest(at("large"))).toHaveLength(MAX_VIEW);
});

it("is ready once all was read, and has it", async () => {
  const { store, state, open } = setUp([value("a", "1"), value("broken", "{")]);
  expect(state.ready).toBe(0);
  open();
  expect(state.ready).toBe(1);
  expect(store.shown(at("a"))).toBe(1);
  expect(store.shown(at("a", "other"))).toBeUndefined();
  expect(store.shown(at("broken"))).toBeUndefined();
});

it("does not move under who looks when another page changes something, unless it is followed", async () => {
  const { store, tell, open } = setUp([value("scroll", "1"), value("draft", '"half"')]);
  open();
  const [looked, followed] = [vi.fn<() => void>(), vi.fn<() => void>()];
  const stop = store.subscribe(at("scroll"), looked, { follows: false });
  store.subscribe(at("draft"), followed, { follows: true });
  tell(false, value("scroll", "2"), value("draft", null));
  expect([store.shown(at("scroll")), store.latest(at("scroll"))]).toEqual([1, 2]);
  expect(looked).not.toHaveBeenCalled();
  // Sent there, gone here.
  expect(store.shown(at("draft"))).toBeUndefined();
  expect(followed).toHaveBeenCalledTimes(1);
  // Who looks next sees it.
  stop();
  expect(store.shown(at("scroll"))).toBe(2);
});

it("keeps what was changed here over what the server said before it knew", async () => {
  const { store, saved, tell, open } = setUp([value("a", "1"), value("b", "1")]);
  store.set(at("a"), 2);
  open();
  expect(store.shown(at("a"))).toBe(2);
  expect(store.shown(at("b"))).toBe(1);
  tell(false, value("a", "3"));
  expect(store.shown(at("a"))).toBe(2);
  await vi.advanceTimersByTimeAsync(2000);
  expect(saved).toEqual([[value("a", "2")]]);
});

it("believes what the server says after a break, but not over what was changed here meanwhile", async () => {
  const { store, tell, open, ask } = setUp([value("a", "1"), value("b", "1"), value("c", "1")]);
  open();
  ask();
  store.set(at("a"), 2);
  store.flush();
  await vi.advanceTimersByTimeAsync(10);
  // It was read before that was stored, and `c` was taken away elsewhere.
  tell(true, value("a", "1"), value("b", "3"));
  expect([store.shown(at("a")), store.shown(at("b")), store.shown(at("c"))]).toEqual([2, 3, undefined]);
});

it("saves the rest when it is closed, and is done after that", async () => {
  const { store, saved, state, open } = setUp();
  const close = open();
  store.set(at("a"), 1);
  close();
  await vi.advanceTimersByTimeAsync(1);
  expect(saved).toEqual([[value("a", "1")]]);
  expect(state.idle).toBe(1);
});

const DRAFT = "draft/a";
const ofDraft = (json: string | null): ViewValue => ({ tab: "", key: DRAFT, value: json });
const OTHERS = { tab: "", key: `other/${DRAFT}` };
const DRAFTED = { tab: "", key: DRAFT };

it("says of a draft what the server may have, as nobody else has written there then", async () => {
  const { store, saved, state, open } = setUp([ofDraft('"one"')]);
  open();
  store.set(DRAFTED, "two");
  await vi.advanceTimersByTimeAsync(1500);
  state.problem = { _tag: "RpcClientError" };
  store.set(DRAFTED, "three");
  await vi.advanceTimersByTimeAsync(1500);
  state.problem = undefined;
  store.set(DRAFTED, "four");
  await vi.advanceTimersByTimeAsync(10_000);
  // The third may have come, though nobody has heard so.
  expect(saved.flat()).toEqual([
    { ...ofDraft('"two"'), known: [markOf('"one"')] },
    { ...ofDraft('"four"'), known: [markOf('"two"'), markOf('"three"')] },
  ]);
  store.set(DRAFTED, undefined);
  await vi.advanceTimersByTimeAsync(1500);
  expect(saved.flat().at(-1)).toEqual({ ...ofDraft(null), known: [markOf('"four"')] });
});

it("takes over what the server has otherwise: another draft beside it, or in its place", async () => {
  const { store, state, open } = setUp();
  open();
  store.set(DRAFTED, "mine");
  state.changed.push({ ...OTHERS, value: '["theirs"]' });
  await vi.advanceTimersByTimeAsync(1500);
  expect([store.shown(DRAFTED), store.shown(OTHERS)]).toEqual(["mine", ["theirs"]]);

  store.set(DRAFTED, "mine, as I leave");
  state.changed.push(ofDraft('"theirs"'), { ...OTHERS, value: '["mine, as I leave"]' });
  store.flush();
  expect([store.shown(DRAFTED), store.shown(OTHERS)]).toEqual(["theirs", ["mine, as I leave"]]);
});

it("sends a draft as one of the last that is on its way without an answer", async () => {
  const { store, saved, last, state, open } = setUp();
  open();
  state.answers = false;
  store.set(DRAFTED, "half");
  await vi.advanceTimersByTimeAsync(1500);
  state.answers = true;
  store.flush();
  expect(saved.flat().map(({ value: json }) => json)).toEqual(['"half"']);
  expect(last).toEqual([true]);
});

it.each([
  // What the server has, what the device knew of it, and which draft is there then, with which other one.
  ["nobody has written since", '"old"', ['"old"'], "kept", undefined],
  ["that page itself was the last to write", '"older"', ['"old"', '"older"'], "kept", undefined],
  ["somebody has written elsewhere", '"newer"', ['"old"'], "newer", ["kept"]],
  ["it was sent elsewhere", null, ['"old"'], undefined, ["kept"]],
  ["it has come after all", '"kept"', ['"old"'], "kept", undefined],
  ["nobody knows, as it is from an app before this", '"old"', undefined, "old", ["kept"]],
])("a draft that the device has kept, where %s", (_what, there, known, shown, others) => {
  const { store, open } = setUp(there === null ? [] : [ofDraft(there)], [
    { ...ofDraft('"kept"'), ...(known === undefined ? {} : { known: known.map(markOf) }) },
  ]);
  open();
  expect(store.shown(DRAFTED)).toBe(shown);
  expect(store.shown(OTHERS)).toEqual(others);
});

it("has all that it had as it is opened again, and wants nothing older from this device then", () => {
  const { store, known, tell, open } = setUp([value("scroll", "1")]);
  open()();
  expect(store.shown(at("scroll"))).toBe(1);
  open();
  tell(true, value("scroll", "2"));
  expect(store.shown(at("scroll"))).toBe(2);
  expect(known).toEqual([false, true]);
});

it("takes a draft away that a page before it could not, also where nobody knows yet what there is", async () => {
  const gone = { ...ofDraft(null), known: [markOf('"one"')] };
  const { store, saved, tell, open, ask, kept } = setUp([], [gone]);
  // Without a connection, the device has nothing to say of drafts.
  open();
  expect(kept()).toEqual([gone]);
  ask();
  tell(true, ofDraft('"one"'));
  expect(store.shown(DRAFTED)).toBeUndefined();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(saved.flat()).toEqual([gone]);
  expect(kept()).toEqual([]);
});

it("takes a draft away after all tries of two pages without a connection have failed", async () => {
  const away = async ({ store, state, open, kept }: ReturnType<typeof setUp>, act: () => void = () => undefined) => {
    open();
    Object.assign(state, { problem: { _tag: "RpcClientError" }, outlives: false });
    act();
    await vi.advanceTimersByTimeAsync(20_000);
    store.flush();
    return kept();
  };
  const first = setUp([ofDraft('"one"')]);
  const left = await away(first, () => {
    first.store.set(DRAFTED, undefined);
  });
  // The next ones are told of no drafts, as this device has nothing to say of them.
  const leftAgain = await away(setUp([], left));
  const { store, saved, tell, open, ask, kept } = setUp([], leftAgain);
  open();
  ask();
  tell(true, ofDraft('"one"'));
  await vi.advanceTimersByTimeAsync(10_000);
  expect(store.shown(DRAFTED)).toBeUndefined();
  // The server takes it away only for who knows what it has.
  expect(saved.flat().map(({ value: text, known = [] }) => [text, known.includes(markOf('"one"'))])).toEqual([
    [null, true],
  ]);
  expect(kept()).toEqual([]);
});

it("leaves a draft there that somebody has gone on with since a page before it took it away", async () => {
  const { store, saved, open } = setUp([ofDraft('"two"')], [{ ...ofDraft(null), known: [markOf('"one"')] }]);
  open();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(store.shown(DRAFTED)).toBe("two");
  expect(saved).toEqual([]);
});

/** A server that comes only later. It reads its list as it is asked for it, and says it when the test lets it. */
const lateServer = (first: ReadonlyArray<ViewValue>, before: ReadonlyArray<SaveViewValue>) => {
  const stored = new Map(first.map((one) => [one.key, one]));
  const next = makeNumbers();
  const followers = new Set<() => () => void>();
  const heard = { ready: 0, whole: 0 };
  let isHere = false;
  const store = makeViewStore(
    null,
    {
      watch: (_owner, onNews) => {
        const follow = () => {
          const [readAt, values] = [next(), [...stored.values()]];
          return () => {
            onNews({ isAll: true, at: readAt, values });
          };
        };
        followers.add(follow);
        if (!isHere) {
          // This device has none to show.
          onNews({ isAll: true, at: 0, values: [] }, true);
        }
        return () => {
          followers.delete(follow);
        };
      },
      save: (_owner, values) =>
        Effect.suspend(() => {
          if (!isHere) {
            return Effect.fail({ _tag: "RpcClientError" });
          }
          for (const { key, value: text } of values) {
            if (text === null) {
              stored.delete(key);
            } else {
              stored.set(key, { tab: "", key, value: text });
            }
          }
          return Effect.succeed({ at: next(), otherwise: [] });
        }),
      outlives: () => true,
      keep: () => undefined,
      takeKept: () => before,
    },
    () => undefined,
  );
  return {
    store,
    stored,
    followers,
    heard,
    open: () =>
      store.open(
        () => {
          heard.ready += 1;
        },
        () => {
          heard.whole += 1;
        },
      ),
    /** It is there, and is asked for its list by all who follow. Each call of what this gives says one of the answers. */
    comes: () => {
      isHere = true;
      return [...followers].map((follow) => follow());
    },
  };
};

it("goes on with a draft that a page before it could not save, also where nobody knows yet what there is", async () => {
  const more = { ...ofDraft('"one two"'), known: [markOf('"one"')] };
  const { store, stored, open, comes } = lateServer([ofDraft('"one"')], [more]);
  open();
  expect([store.shown(DRAFTED), store.shown(OTHERS)]).toEqual(["one two", undefined]);
  comes()[0]?.();
  expect([store.shown(DRAFTED), store.shown(OTHERS)]).toEqual(["one two", undefined]);
  await vi.advanceTimersByTimeAsync(10_000);
  expect([...stored.values()]).toEqual([ofDraft('"one two"')]);
});

describe("a draft that a page kept without a connection, and that nobody has touched since", () => {
  const KEPT = { ...ofDraft('"one two"'), known: [markOf('"one"')] };
  /** The page is there again, before the server is. */
  const openedAgain = () => {
    const page = setUp([], [KEPT]);
    page.store.open(() => undefined);
    page.tellOfDevice();
    return page;
  };

  it("stays where it is while nobody else has written there", async () => {
    const { store, saved, last } = openedAgain();
    await vi.advanceTimersByTimeAsync(10_000);
    expect([saved.flat(), last]).toEqual([[KEPT], [true]]);
    expect([store.shown(DRAFTED), store.shown(OTHERS)]).toEqual(["one two", undefined]);
  });

  it("gives way to what somebody has written elsewhere, and is the other one then", async () => {
    const { store, state, last, ask, tell } = openedAgain();
    state.changed.push(ofDraft('"one, theirs"'), { ...OTHERS, value: '["one two"]' });
    ask();
    await vi.advanceTimersByTimeAsync(1500);
    tell(true, ofDraft('"one, theirs"'));
    // By this the server leaves theirs in its place, also for them.
    expect(last).toEqual([true]);
    expect([store.shown(DRAFTED), store.shown(OTHERS)]).toEqual(["one, theirs", ["one two"]]);
  });

  it("is the person's own again once they write there", async () => {
    const { store, saved, last } = openedAgain();
    store.set(DRAFTED, "one two three");
    await vi.advanceTimersByTimeAsync(10_000);
    expect([saved.flat(), last]).toEqual([[{ ...KEPT, value: '"one two three"' }], [false]]);
  });

  it("takes nothing along that is written elsewhere in the page", async () => {
    const { store, saved, last } = openedAgain();
    const elsewhere = { tab: "", key: "draft/b" };
    store.set(elsewhere, "typed now");
    await vi.advanceTimersByTimeAsync(10_000);
    const sent = saved.map((values, index) => [values.map(({ key }) => key), last[index]]);
    expect(sent.toSorted(([one = []], [other = []]) => String(one).localeCompare(String(other)))).toEqual([
      [["draft/a"], true],
      [["draft/b"], false],
    ]);
  });
});

it.each([["before"], ["after"]])(
  "offers a draft from elsewhere, and leaves away what was sent, where the list that was read first comes %s the answer",
  async (when) => {
    const [sent, gone] = [
      { tab: "", key: "draft/sent" },
      { tab: "", key: "other/draft/sent" },
    ];
    const list = [ofDraft('"one, theirs"'), { ...sent, value: '"to be sent"' }, { ...gone, value: '["older"]' }];
    const { store, state, open, ask, tell } = setUp([ofDraft('"one"'), ...list.slice(1)]);
    open();
    ask();
    store.set(DRAFTED, "one, mine");
    store.set(sent, undefined);
    state.changed.push({ ...OTHERS, value: '["one, theirs"]' }, { ...gone, value: null });
    if (when === "before") {
      tell(true, ...list);
    }
    await vi.advanceTimersByTimeAsync(1500);
    if (when === "after") {
      tell(true, ...list);
    }
    expect([DRAFTED, OTHERS, sent, gone].map(store.shown)).toEqual([
      "one, mine",
      ["one, theirs"],
      undefined,
      undefined,
    ]);
    // What is asked for after that counts again.
    ask();
    tell(true, ofDraft('"theirs again"'));
    expect([DRAFTED, OTHERS].map(store.shown)).toEqual(["theirs again", undefined]);
  },
);

it("does not show a draft again that was taken away, where several parts of the page have the drafts open", async () => {
  const gone = { ...ofDraft(null), known: [markOf('"one"')] };
  const { store, stored, open, comes } = lateServer([ofDraft('"one"')], [gone]);
  open();
  open();
  await vi.advanceTimersByTimeAsync(5000);
  const [first, ...others] = comes();
  first?.();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(stored.size).toBe(0);
  // What the server had read before that comes only now.
  others.forEach((answer) => {
    answer();
  });
  expect(store.shown(DRAFTED)).toBeUndefined();
});

it("hears of a store once, however many have it open, until the last one has closed it", () => {
  const { store, followers, heard, open, comes } = lateServer([ofDraft('"one"')], []);
  const [closeFirst, closeSecond] = [open(), open()];
  expect([followers.size, heard]).toEqual([1, { ready: 2, whole: 0 }]);
  comes()[0]?.();
  expect(heard).toEqual({ ready: 2, whole: 2 });
  // Who comes later finds it there.
  const closeThird = open();
  expect([followers.size, heard]).toEqual([1, { ready: 3, whole: 3 }]);
  closeFirst();
  closeSecond();
  expect(followers.size).toBe(1);
  expect(store.shown(DRAFTED)).toBe("one");
  closeThird();
  expect(followers.size).toBe(0);
});

it("keeps a draft on the device from the first letter on, until the server has it", async () => {
  const { store, open, kept } = setUp();
  open();
  store.set(DRAFTED, "o");
  expect(kept()).toEqual([{ ...ofDraft('"o"'), known: [null] }]);
  await vi.advanceTimersByTimeAsync(1500);
  expect(kept()).toEqual([]);
});
