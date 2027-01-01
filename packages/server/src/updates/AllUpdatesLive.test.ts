import { changedBy } from "@loft/domain/SettingsChange";
import type { GlobalSettings } from "@loft/domain/Settings";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import { updatableId } from "@loft/domain/Updatable";
import { UpdateFailed } from "@loft/plugin/server/Updatables";
import type { UpdatableThing } from "@loft/plugin/server/Updatables";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Catalog } from "../catalog/Catalog.ts";
import { Changes } from "../changes/Changes.ts";
import { makeAllUpdates } from "./AllUpdatesLive.ts";

/** Things of one kind that are what a test says, and the order in which they were updated. */
const makeHere = Effect.gen(function* () {
  let settings: GlobalSettings = {};
  let told = 0;
  const all = yield* makeAllUpdates().pipe(
    Effect.provide([
      Layer.mock(Changes, {
        server: "this one",
        tell: () =>
          Effect.sync(() => {
            told += 1;
          }),
      }),
      Layer.mock(Catalog, {
        settings: Effect.sync(() => settings),
        changeSettings: (change) =>
          Effect.sync(() => {
            settings = changedBy(settings, change);
          }),
      }),
    ]),
  );
  const done: Array<string> = [];
  const things = new Map<string, Array<UpdatableThing>>();
  /** One with a newer version, which has that once it is updated. */
  const add = Effect.fnUntraced(function* (kind: string, id: string, more: Partial<UpdatableThing> = {}) {
    if (!things.has(kind)) {
      things.set(kind, []);
      yield* all.add({ id: kind, title: kind, all: Effect.sync(() => things.get(kind) ?? []) });
    }
    const become = (thing: UpdatableThing) => {
      things.set(kind, [...(things.get(kind) ?? []).filter((one) => one.id !== id), thing]);
    };
    const thing: UpdatableThing = {
      id,
      name: id,
      version: "1",
      newer: "2",
      update: () =>
        Effect.sync(() => {
          done.push(id);
          become({ id, name: id, version: "2", update: { _tag: "Look" } });
        }),
      ...more,
    };
    become(thing);
    return { id: updatableId(kind, id), become: (next: Partial<UpdatableThing>) => become({ ...thing, ...next }) };
  });
  const shown = (id: string) => Effect.map(all.now, (now) => now.things.find((one) => one.id === id));
  return {
    all,
    add,
    done,
    shown,
    set: (next: GlobalSettings) => {
      settings = next;
    },
    settings: () => settings,
    told: () => told,
  };
});

it.effect("waits for as long as an agent would lose something, and no longer once a person says so", () =>
  Effect.gen(function* () {
    const { all, add, done, shown } = yield* makeHere;
    let working = 2;
    const agents = Effect.sync(() => working);
    const [first, other] = [yield* add("boats", "one", { agents }), yield* add("boats", "other", { agents })];
    yield* all.start(first.id, { isNow: false });
    yield* all.start(other.id, { isNow: false });
    const waiting = yield* shown(first.id).pipe(
      passing("1 minute"),
      waitUntil("it to wait", (one) => one?.doing !== null),
    );
    expect(waiting?.doing).toEqual({ _tag: "Waiting", agents: 2 });
    expect(done).toEqual([]);
    yield* all.start(other.id, { isNow: true });
    yield* shown(other.id).pipe(waitUntil("the newer one", (one) => one?.version === "2"));
    expect(done).toEqual(["other"]);
    working = 0;
    yield* shown(first.id).pipe(
      passing("5 seconds"),
      waitUntil("the newer one", (one) => one?.version === "2"),
    );
    expect(yield* shown(first.id)).toMatchObject({ newer: null, doing: null, problem: null });
  }),
);

it.effect("says how far it is, and why it failed until there is another version", () =>
  Effect.gen(function* () {
    const { all, add, shown, told } = yield* makeHere;
    const goOn = yield* Deferred.make<void>();
    const { id, become } = yield* add("boats", "one", {
      update: (tell) =>
        tell("Downloading", 0.5).pipe(
          Effect.andThen(Deferred.await(goOn)),
          Effect.andThen(Effect.fail(new UpdateFailed({ detail: "It didn't start" }))),
        ),
    });
    yield* all.start(id, { isNow: false });
    yield* shown(id).pipe(
      waitUntil(
        "the step",
        (one) => one?.doing?._tag === "Going" && one.doing.step === "Downloading" && one.doing.part === 0.5,
      ),
    );
    yield* Deferred.succeed(goOn, undefined);
    yield* shown(id).pipe(waitUntil("the reason", (one) => one?.problem === "It didn't start" && one.doing === null));
    yield* Effect.sync(told).pipe(waitUntil("pages to be told", (count) => count === 1));
    become({ newer: "3" });
    expect(yield* shown(id)).toMatchObject({ newer: "3", problem: null });
  }),
);

it.effect("updates all but what a person has to look at first, and Loft itself last", () =>
  Effect.gen(function* () {
    const { all, add, done } = yield* makeHere;
    const loft = yield* add("loft", "loft");
    const goOn = yield* Deferred.make<void>();
    yield* add("boats", "slow", {
      update: () =>
        Effect.andThen(
          Deferred.await(goOn),
          Effect.sync(() => void done.push("slow")),
        ),
    });
    yield* add("boats", "busy", { agents: Effect.succeed(1) });
    yield* add("boats", "untested", { isUntested: true });
    yield* add("boats", "by hand", { update: { _tag: "Command", text: "boat update" } });
    yield* all.startAll;
    yield* Effect.void.pipe(passing("1 minute"));
    expect(done).toEqual([]);
    yield* Deferred.succeed(goOn, undefined);
    yield* Effect.sync(() => done.length).pipe(
      passing("5 seconds"),
      waitUntil("both", (count) => count === 2),
    );
    expect(done).toEqual(["slow", "loft"]);
    expect(yield* Effect.flip(all.start(loft.id, { isNow: false }))).toMatchObject({ _tag: "Rejected" });
  }),
);

it.effect("updates by itself only the kinds for which that was chosen, and none that failed again", () =>
  Effect.gen(function* () {
    const { all, add, done, settings } = yield* makeHere;
    let tries = 0;
    yield* add("boats", "one");
    yield* add("boats", "untested", { isUntested: true });
    yield* add("boats", "broken", {
      update: () =>
        Effect.suspend(() => {
          tries += 1;
          return Effect.fail(new UpdateFailed({ detail: "It didn't start" }));
        }),
    });
    yield* add("cars", "other");
    yield* Effect.void.pipe(passing("20 minutes"));
    expect(done).toEqual([]);
    yield* all.say("boats", "itself");
    expect(settings()).toEqual({ updates: { kinds: { boats: "itself" } } });
    yield* Effect.sync(() => done.length).pipe(
      passing("5 minutes"),
      waitUntil("the first", (count) => count > 0),
    );
    yield* Effect.void.pipe(passing("30 minutes"));
    expect([done, tries]).toEqual([["one"], 1]);
    expect((yield* all.now).kinds).toEqual([
      { id: "boats", title: "boats", mode: "itself" },
      { id: "cars", title: "cars", mode: "tell" },
    ]);
  }),
);

it.effect("shows the wait, allows one manual install and installs only eligible harnesses on schedule", () =>
  Effect.gen(function* () {
    const { add, all, done, set, shown } = yield* makeHere;
    set({ updates: { kinds: { harnesses: "itself" }, exceptions: { "harnesses/stable": "manual" } } });
    const release = { publishedAt: "1969-12-29T00:20:00Z" };
    const fresh = { release, isUntested: true } as const;
    const first = yield* add("harnesses", "first", fresh);
    yield* add("harnesses", "second", fresh);
    yield* add("harnesses", "stable", fresh);
    yield* add("harnesses", "urgent", { ...fresh, release: { ...release, security: true } });
    expect((yield* shown(first.id))?.waitMillis).toBe(1200000);
    yield* all.start(first.id, { isNow: false });
    yield* Effect.void.pipe(passing("10 minutes"));
    expect(done).toEqual(["first", "urgent"]);
    yield* Effect.void.pipe(passing("15 minutes"));
    expect(done).toEqual(["first", "urgent", "second"]);
  }),
);
