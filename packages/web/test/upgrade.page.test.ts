import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { afterEach, expect, it, vi } from "@effect/vitest";

import { compare, fileIn, followingUpgrades, misfits, putAwayOutdated } from "../src/connection/upgrade.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A page of the app: its version, and what requests it knows. */
interface Page {
  readonly version: string;
  readonly api: string;
  /** Whether an agent has made it. */
  readonly isOfAgent?: boolean;
}
const pageOf = ({ version, api }: Page) =>
  `<meta name="loft-api" content="${api}"><script type="module" crossorigin src="/assets/index-${version}.js"></script>`;
const [ONE, SAME, OTHER]: ReadonlyArray<Page> & { readonly length: 3 } = [
  { version: "one", api: "a" },
  { version: "two", api: "a" },
  { version: "three", api: "b" },
] as const;

/** A tab, and a server that has some version of the page. Loaded again, the tab has the one of the server. */
const tab = (own: Page) => {
  const kept = new Map<string, string>();
  const seen = {
    own,
    served: own,
    status: 200,
    asked: 0,
    reloads: 0,
    cache: "",
    lacks: "",
    isTouched: false,
    age: 2000,
  };
  const html = () => new DOMParser().parseFromString(pageOf(seen.own), "text/html");
  vi.stubGlobal("document", { querySelector: (selector: string) => html().querySelector(selector) });
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
  });
  vi.stubGlobal("performance", { now: () => seen.age });
  vi.stubGlobal("navigator", {
    get userActivation() {
      return { hasBeenActive: seen.isTouched };
    },
  });
  vi.stubGlobal("fetch", (path: string, { cache = "default" }: RequestInit) => {
    if (path !== "/") {
      return Promise.resolve(new Response(null, { status: path === seen.lacks ? 404 : 200 }));
    }
    seen.asked += 1;
    seen.cache = cache;
    return Promise.resolve(
      new Response(pageOf(seen.served), {
        status: seen.status,
        headers: seen.served.isOfAgent === true ? { "loft-app-build": "agent" } : {},
      }),
    );
  });
  vi.stubGlobal("window", {
    location: {
      reload: () => {
        seen.reloads += 1;
        seen.own = seen.served;
      },
    },
  });
  misfits.setState({ api: undefined, putAway: undefined });
  return seen;
};
const saysSo = () => {
  const { api, putAway } = misfits.getState();
  return api !== undefined && api !== putAway;
};

it.effect("says nothing of another version that understands the same requests, and loads nothing again for it", () =>
  Effect.gen(function* () {
    const seen = tab(ONE);
    seen.served = SAME;
    yield* compare();
    expect([saysSo(), seen.reloads]).toEqual([false, 0]);
    // One that the browser has kept says nothing of what the server has.
    expect(seen.cache).toBe("no-store");
  }),
);

it.effect("says it of the build of an agent, there and back, though the requests are the same", () =>
  Effect.gen(function* () {
    const seen = tab(ONE);
    const made = { ...SAME, isOfAgent: true };
    Object.assign(seen, { served: made, isTouched: true });
    yield* compare();
    expect([saysSo(), seen.reloads]).toEqual([true, 0]);
    // The person loads it again.
    seen.own = made;
    yield* compare();
    expect(saysSo()).toBe(false);
    seen.served = ONE;
    yield* compare();
    expect(saysSo()).toBe(true);
    seen.own = ONE;
    yield* compare();
    expect(saysSo()).toBe(false);
    // From now on it is as with all others.
    seen.served = SAME;
    yield* compare();
    expect(saysSo()).toBe(false);
  }),
);

it.effect("loads a page again that nobody has touched for the build of an agent", () =>
  Effect.gen(function* () {
    const seen = tab(ONE);
    seen.served = { ...SAME, isOfAgent: true };
    yield* compare();
    expect(seen).toMatchObject({ own: SAME, reloads: 1 });
  }),
);

it.effect("says it where the requests are others, until that is put away, and leaves the page to the person", () =>
  Effect.gen(function* () {
    const seen = tab(ONE);
    Object.assign(seen, { served: OTHER, isTouched: true });
    yield* compare();
    expect([saysSo(), seen.reloads]).toEqual([true, 0]);
    putAwayOutdated();
    yield* compare();
    expect(saysSo()).toBe(false);
    // The next update is news again.
    seen.served = { version: "four", api: "c" };
    yield* compare();
    expect(saysSo()).toBe(true);
    // The version from before is back.
    seen.served = ONE;
    yield* compare();
    expect([saysSo(), seen.reloads]).toEqual([false, 0]);
  }),
);

it.effect("loads a page again that was just opened and that nobody has touched, and not to and fro", () =>
  Effect.gen(function* () {
    const seen = tab(ONE);
    seen.served = OTHER;
    yield* compare();
    expect(seen).toMatchObject({ own: OTHER, reloads: 1 });
    seen.served = ONE;
    yield* compare();
    expect(seen.reloads).toBe(2);
    // Two servers of two versions answer in turns: from now on it only says so.
    seen.served = OTHER;
    yield* compare();
    expect([saysSo(), seen.reloads]).toEqual([true, 2]);
  }),
);

it.effect.each([
  ["that somebody has touched", { isTouched: true }],
  ["that has been open for a while", { age: 70_000 }],
] as const)("never loads a page again %s, also not for a part that is gone", ([_which, how]) =>
  Effect.gen(function* () {
    const part = "/assets/settings-abcd1234.js";
    const seen = tab(ONE);
    Object.assign(seen, { served: OTHER, lacks: part, ...how });
    yield* compare(part);
    expect(seen.reloads).toBe(0);
  }),
);

it.effect("loads itself again for a part that no server has, though its page is the same", () =>
  Effect.gen(function* () {
    const seen = tab(ONE);
    const part = "/assets/settings-abcd1234.js";
    // It is there by now: whoever asks again gets it.
    yield* compare(part);
    expect(seen.reloads).toBe(0);
    seen.lacks = part;
    yield* compare();
    expect(seen.reloads).toBe(0);
    yield* compare(part);
    expect(seen.reloads).toBe(1);
    yield* compare(part);
    expect(seen.reloads).toBe(1);
  }),
);

const free = () => true;

it.effect("loads a page again that somebody has used once it is free, for any other version, and not back again", () =>
  Effect.gen(function* () {
    const seen = tab(ONE);
    Object.assign(seen, { served: SAME, isTouched: true });
    expect(yield* compare(undefined, () => false)).toBe(true);
    expect(seen.reloads).toBe(0);
    expect(yield* compare(undefined, free)).toBe(false);
    expect(seen).toMatchObject({ own: SAME, reloads: 1 });
    // The server of the version before still answers now and then.
    seen.served = ONE;
    yield* TestClock.adjust("10 minutes");
    expect(yield* compare(undefined, free)).toBe(false);
    expect(seen.reloads).toBe(1);
    // The next update is another one.
    seen.served = OTHER;
    yield* compare(undefined, free);
    expect(seen).toMatchObject({ own: OTHER, reloads: 2 });
  }),
);

it.effect("asks the server again only once the page is free, and then goes", () =>
  Effect.gen(function* () {
    const seen = tab(ONE);
    Object.assign(seen, { served: SAME, isTouched: true });
    let isFree = false;
    const { want, follow } = yield* followingUpgrades(() => isFree);
    yield* Effect.forkScoped(follow, { startImmediately: true });
    want();
    yield* TestClock.adjust("5 minutes");
    expect([seen.asked, seen.reloads]).toEqual([1, 0]);
    isFree = true;
    yield* TestClock.adjust("20 seconds");
    expect([seen.asked, seen.reloads]).toEqual([2, 1]);
  }),
);

it.effect("knows nothing of a server that does not answer with the app", () =>
  Effect.gen(function* () {
    const seen = tab(ONE);
    Object.assign(seen, { served: OTHER, status: 502 });
    yield* compare();
    expect([saysSo(), seen.reloads]).toEqual([false, 0]);
  }),
);

it.effect("looks at once and a minute later when it is connected, and not again for each that cannot be read", () =>
  Effect.gen(function* () {
    const seen = tab(ONE);
    const { want, connected, follow } = yield* followingUpgrades(() => false);
    yield* Effect.forkScoped(follow, { startImmediately: true });
    for (let count = 0; count < 20; count += 1) {
      want();
      yield* TestClock.adjust("100 millis");
    }
    expect(seen.asked).toBe(1);
    yield* TestClock.adjust("20 seconds");
    expect(seen.asked).toBe(2);
    yield* Effect.forkScoped(connected, { startImmediately: true });
    yield* TestClock.adjust("10 seconds");
    expect(seen.asked).toBe(3);
    yield* TestClock.adjust("1 minute");
    expect(seen.asked).toBe(4);
  }),
);

it.each([
  ["Failed to fetch dynamically imported module: https://loft.example/assets/Settings-a1.js", "/assets/Settings-a1.js"],
  ["Unable to preload CSS for /assets/Dock-b2.css", "/assets/Dock-b2.css"],
  ["Importing a module script failed.", undefined],
])("finds the file in %j", (message, file) => {
  expect(fileIn(message)).toBe(file);
});
