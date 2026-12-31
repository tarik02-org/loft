import { ProjectId } from "@loft/domain/Project";
import { Self } from "@loft/plugin/Self";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import { afterEach, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import type { UnplacedMine } from "../src/contract/Adapters.ts";
import type { AccountId } from "../src/contract/Forge.ts";
import { Mine } from "../src/server/Mine.ts";
import { MineLive } from "../src/server/MineLive.ts";
import {
  FORGE_TOKEN,
  aPull,
  asked,
  mine as onHost,
  myIssues,
  partial,
  resetForge,
  tokens,
} from "../src/testing/fakeForge.ts";
import { PLUGIN } from "../src/topics.ts";
import { makeCodingHost } from "./codingHost.ts";

afterEach(resetForge);

const pull = (number: number, why: UnplacedMine["why"]): UnplacedMine => ({
  repository: "acme/app",
  number,
  url: "",
  title: `Change ${number}`,
  author: null,
  updatedAt: number,
  state: "open",
  head: null,
  labels: [],
  merging: "unknown",
  why,
});
const timesAsked = () => asked.filter(({ what }) => what === "mine").length;
const timesAskedForIssues = () => asked.filter(({ what }) => what === "my issues").length;

const makeHere = Effect.gen(function* () {
  const host = yield* makeCodingHost();
  const { id: accountId } = yield* host.account([ProjectId.make("app")]);
  const told: Array<string> = [];
  const off = new Set<string>();
  const context = yield* Layer.build(
    MineLive.pipe(
      Layer.provide(
        Layer.succeed(Self, {
          id: PLUGIN,
          name: "Coding",
          tell: (topic) => Effect.sync(() => void told.push(topic)),
        }),
      ),
      Layer.provide(Layer.mock(TurnedOff, { has: (row) => Effect.sync(() => off.has(row)) })),
      Layer.provide(host.layer),
    ),
  );
  const mine = Context.get(context, Mine);
  return {
    ...mine,
    accountId,
    told,
    off,
    numbers: Effect.map(mine.pulls, ({ accounts }) =>
      accounts.map(({ items, isCurrent }) => ({
        isCurrent,
        pulls: items.map(({ ref, why }) => `${ref.number} ${why}`),
      })),
    ),
  };
});
const refOf = (accountId: AccountId, number: number) =>
  ({ accountId, repository: "Acme/App", kind: "pull", number }) as const;

it.effect("asks the host once for all windows that look, and tells them only what is new", () =>
  Effect.gen(function* () {
    onHost.set(FORGE_TOKEN, [pull(1, "asked")]);
    const here = yield* makeHere;
    expect(yield* here.numbers).toEqual([{ isCurrent: false, pulls: [] }]);
    yield* Effect.all([here.lookAtPulls, here.lookAtPulls, here.lookAtPulls], { concurrency: "unbounded" });
    yield* TestClock.adjust("40 seconds");
    yield* here.lookAtPulls;
    expect([timesAsked(), here.told]).toEqual([1, ["mine"]]);
    expect(yield* here.numbers).toEqual([{ isCurrent: true, pulls: ["1 asked"] }]);
    yield* TestClock.adjust("20 seconds");
    yield* here.lookAtPulls;
    expect([timesAsked(), here.told]).toEqual([2, ["mine"]]);
  }),
);

it.effect("asks four times an hour while the app is only open, and not at all while nobody has it open", () =>
  Effect.gen(function* () {
    const here = yield* makeHere;
    yield* TestClock.adjust("3 hours");
    expect(timesAsked()).toBe(0);
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* here.shown;
        yield* here.shown;
        yield* TestClock.adjust("1 hour");
      }),
    );
    const inAnHour = timesAsked();
    expect(inAnHour).toBe(4);
    yield* TestClock.adjust("3 hours");
    expect(timesAsked()).toBe(inAnHour);
    // What was read then is no count for who opens it now.
    expect(yield* here.numbers).toEqual([{ isCurrent: false, pulls: [] }]);
  }),
);

it.effect("keeps what was read last as the host does not answer, and lets nobody count by it", () =>
  Effect.gen(function* () {
    onHost.set(FORGE_TOKEN, [pull(1, "asked")]);
    const here = yield* makeHere;
    yield* here.lookAtPulls;
    tokens.set(FORGE_TOKEN, "unknown");
    yield* TestClock.adjust("1 minute");
    yield* here.lookAtPulls;
    expect((yield* here.pulls).accounts).toMatchObject([
      { items: [{ title: "Change 1" }], isRead: true, isCurrent: false, problem: "The host does not answer" },
    ]);
    here.off.add(here.accountId);
    expect(yield* here.numbers).toEqual([]);
  }),
);

it.effect("asks for issues only while somebody looks at them, and knows at once that Loft has closed one", () =>
  Effect.gen(function* () {
    const { why: _why, head: _head, merging: _merging, ...issue } = pull(5, "own");
    myIssues.set(FORGE_TOKEN, [
      { ...issue, state: "open", labels: [], createdAt: 0, why: "assigned" },
      { ...issue, number: 6, state: "open", labels: [], createdAt: 0, why: "own" },
    ]);
    const here = yield* makeHere;
    yield* here.shown;
    yield* TestClock.adjust("1 hour");
    expect(timesAskedForIssues()).toBe(0);
    yield* here.lookAtIssues;
    yield* here.note({ ...refOf(here.accountId, 5), kind: "issue" }, "over");
    const [first] = (yield* here.issues).accounts;
    expect(first?.items.map(({ ref: { kind, number }, why }) => [kind, number, why])).toEqual([["issue", 6, "own"]]);
    expect([timesAskedForIssues(), here.told.includes("myIssues")]).toEqual([1, true]);
  }),
);

it.effect("lets nobody count by what the host did not look through", () =>
  Effect.gen(function* () {
    onHost.set(FORGE_TOKEN, [pull(1, "asked")]);
    partial.add(FORGE_TOKEN);
    const here = yield* makeHere;
    yield* here.lookAtPulls;
    expect((yield* here.pulls).accounts).toMatchObject([
      { items: [{ title: "Change 1" }], isRead: true, isCurrent: false, isPartial: true, problem: null },
    ]);
  }),
);

it.effect("knows at once what Loft itself has merged or reviewed", () =>
  Effect.gen(function* () {
    onHost.set(FORGE_TOKEN, [pull(1, "asked"), pull(2, "asked"), pull(3, "own")]);
    const here = yield* makeHere;
    yield* here.lookAtPulls;
    yield* here.note(refOf(here.accountId, 1), "reviewed");
    yield* here.note(refOf(here.accountId, 3), "over");
    expect(yield* here.numbers).toEqual([{ isCurrent: true, pulls: ["1 other", "2 asked"] }]);
    expect([timesAsked(), here.told.length]).toEqual([1, 3]);
  }),
);

it.effect("shows at once how something is that Loft has changed, and what was closed comes back with it", () =>
  Effect.gen(function* () {
    onHost.set(FORGE_TOKEN, [pull(1, "asked"), pull(3, "own")]);
    const here = yield* makeHere;
    yield* here.lookAtPulls;
    const now = (number: number, more: Parameters<typeof aPull>[1]) =>
      here.changed(refOf(here.accountId, number), aPull(number, more));
    const labels = [{ name: "tides", color: null }];
    yield* now(1, { state: "draft", title: "Later", author: null, labels });
    const [first] = (yield* here.pulls).accounts;
    expect(first?.items[0]).toMatchObject({ title: "Later", state: "draft", why: "asked", labels });
    yield* now(3, { state: "closed" });
    expect(yield* here.numbers).toMatchObject([{ pulls: ["1 asked"] }]);
    yield* now(3, { state: "open" });
    // That there are no checks is something else than that nobody has said it.
    expect((yield* here.pulls).accounts[0]?.items[0]).not.toHaveProperty("checked");
    // Nobody knows why one of somebody else would be in the list.
    yield* now(4, { state: "open", author: null });
    expect(yield* here.numbers).toMatchObject([{ pulls: ["3 own", "1 asked"] }]);
    expect(timesAsked()).toBe(1);
  }),
);
