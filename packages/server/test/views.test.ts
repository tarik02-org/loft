// @module-tag database
import { waitFor } from "@loft/domain/testing/waiting";
import { canBeSaved, markOf, MAX_VIEW, MAX_VIEWS, MAX_VIEWS_SIZE, ViewNews } from "@loft/domain/View";
import type { ViewOwner, ViewValue } from "@loft/domain/View";
import { ProjectId } from "@loft/domain/Project";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { expect, layer } from "@effect/vitest";

import { Views } from "../src/views/Views.ts";
import { Projects } from "../src/projects/Projects.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";

const encodeNews = Schema.encodeEffect(ViewNews);

const project = Effect.gen(function* () {
  return (yield* (yield* Projects).create({ parentId: null, environmentIds: [] })).id;
});
const at = (tab: string, key: string, value: string | null): ViewValue => ({ tab, key, value });
const save = Effect.fnUntraced(function* (owner: ViewOwner, ...values: ReadonlyArray<ViewValue>) {
  yield* (yield* Views).save(owner, "one", values);
});
const all = Effect.fnUntraced(function* (owner: ViewOwner) {
  const [first] = yield* (yield* Views).watch(owner, "one").pipe(Stream.take(1), Stream.runCollect);
  return new Map(first?.values.map(({ tab, key, value }) => [`${tab} ${key}`, value]));
});
/** As it will be then. */
const tidyAfter = (days: number) =>
  Effect.gen(function* () {
    const later = (yield* Clock.currentTimeMillis) + Duration.toMillis(Duration.days(days));
    const { tidy } = yield* Views;
    yield* TestClock.setTime(later).pipe(Effect.andThen(tidy), Effect.provide(TestClock.layer()));
  });

const draft = (value: string | null) => at("", "draft/a", value);
const others = (...values: ReadonlyArray<string>) => at("", "other/draft/a", JSON.stringify(values));
/** Saves a draft from a page that knows these of it, and says what it is told, and what there is then. */
const saveKnowing = Effect.fnUntraced(function* (
  owner: ViewOwner,
  value: string | null,
  known: ReadonlyArray<string | null>,
  isLast?: boolean,
) {
  const { otherwise: told } = yield* (yield* Views).save(
    owner,
    "one",
    [{ ...draft(value), known: known.map(markOf) }],
    isLast,
  );
  const now = yield* all(owner);
  return { told, there: [" draft/a", " other/draft/a"].flatMap((name) => now.get(name) ?? []) };
});

layer(LoftThatStops(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("keeps each value by its tab and key over a restart, and the last one counts", () =>
    Effect.gen(function* () {
      const [one, other] = yield* onServer(Effect.all([project, project]));
      yield* onServer(
        Effect.gen(function* () {
          yield* save(one, at("a", "k", "1"), at("b", "k", "2"), at("a", "k", "3"), at("", "gone", "4"));
          yield* save(one, at("", "gone", null), at("a", "never", null));
          yield* save(other, at("a", "k", "5"));
          yield* save(null, at("", "k", "6"));
          // Characters that people can paste, and `jsonb` refuses.
          yield* save(null, at("", "odd", JSON.stringify("\u0000 \ud800")));
        }),
      );
      yield* restart();
      expect(yield* onServer(all(one))).toEqual(
        new Map([
          ["a k", "3"],
          ["b k", "2"],
        ]),
      );
      expect(yield* onServer(all(other))).toEqual(new Map([["a k", "5"]]));
      expect(yield* onServer(all(null))).toEqual(
        new Map([
          [" k", "6"],
          [" odd", String.raw`"\u0000 \ud800"`],
        ]),
      );
    }),
  );

  it.effect("tells other pages of a change, and not the one that made it", () =>
    onServer(
      Effect.gen(function* () {
        const seen = yield* Effect.gen(function* () {
          const [id, other] = yield* Effect.all([project, project]);
          const views = yield* Views;
          const listening = yield* Latch.make();
          let count = 0;
          const news = (page: string) =>
            views.watch(id, page).pipe(
              // Each is told of all at first.
              Stream.tap(({ isAll }) => {
                count += isAll ? 1 : 0;
                return count === 2 ? listening.open : Effect.void;
              }),
              Stream.takeUntil(({ values }) => values.some(({ key }) => key === "last")),
              Stream.runCollect,
              Effect.forkScoped,
            );
          const watching = yield* Effect.all([news("one"), news("two")]);
          yield* listening.await;
          yield* views.save(id, "one", [at("a", "k", "1")]);
          yield* views.save(other, "three", [at("a", "k", "2")]);
          yield* views.save(id, "three", [at("a", "last", null)]);
          return yield* Effect.forEach(watching, Fiber.join);
        }).pipe(Effect.scoped, waitFor("the last news of both pages"));
        const said = { at: expect.any(Number) };
        const nothing = { ...said, isAll: true, values: [] };
        const last = { ...said, isAll: false, values: [at("a", "last", null)] };
        expect(seen).toEqual([
          [nothing, last],
          [nothing, { ...said, isAll: false, values: [at("a", "k", "1")] }, last],
        ]);
      }),
    ),
  );

  it.effect("numbers what it says in the order in which it came about, also over a restart", () =>
    Effect.gen(function* () {
      const id = yield* onServer(project);
      const inOrder = Effect.gen(function* () {
        const views = yield* Views;
        const heard = yield* Queue.unbounded<ViewNews>();
        yield* views.watch(id, "two").pipe(
          Stream.runForEach((news) => Queue.offer(heard, news)),
          Effect.forkScoped,
        );
        const list = yield* Queue.take(heard);
        const own = yield* views.save(id, "two", [at("a", "k", "1")]);
        const other = yield* views.save(id, "one", [at("a", "k", "2")]);
        const news = yield* Queue.take(heard);
        expect(news.at).toBe(other.at);
        return [list.at, own.at, other.at];
      }).pipe(Effect.scoped, waitFor("the news of the other page"));
      const before = yield* onServer(inOrder);
      yield* restart();
      const numbers = [...before, ...(yield* onServer(inOrder))];
      expect(numbers).toEqual([...new Set(numbers)].toSorted((one, other) => one - other));
    }),
  );

  it.effect("goes with its project, and is refused for one that there is not", () =>
    onServer(
      Effect.gen(function* () {
        const id = yield* project;
        yield* save(id, at("a", "k", "1"));
        yield* (yield* Projects).remove([id]);
        const errors = [Effect.flip(save(id, at("a", "k", "2"))), Effect.flip(all(id))];
        const unknown = Effect.flip(save(ProjectId.make("no-such"), at("a", "k", "2")));
        const tags = (yield* Effect.all([...errors, unknown])).map(({ _tag }) => _tag);
        expect(tags).toEqual(["NotFound", "NotFound", "NotFound"]);
      }),
    ),
  );

  it.effect("forgets what belongs to a tab a month after it was closed, but never what is in no tab", () =>
    onServer(
      Effect.gen(function* () {
        const id = yield* project;
        const projects = yield* Projects;
        const arrange = (...tabs: ReadonlyArray<string>) =>
          projects.saveLayout(id, { panels: Object.fromEntries(tabs.map((tab) => [tab, { id: tab }])) });
        yield* save(id, at("open", "k", "1"), at("closed", "k", "2"), at("back", "k", "3"), at("", "draft", "4"));
        yield* arrange("open");
        yield* tidyAfter(0);
        yield* arrange("open", "back");
        yield* tidyAfter(29);
        const before = [...(yield* all(id)).keys()].toSorted();
        yield* arrange("open");
        yield* tidyAfter(31);
        const after = [...(yield* all(id)).keys()].toSorted();
        const found = { before, after };
        expect(found).toEqual({
          before: [" draft", "back k", "closed k", "open k"],
          after: [" draft", "back k", "open k"],
        });
      }),
    ),
  );

  it.effect("holds a limited number of values, and lets go of those changed longest ago, drafts last", () =>
    onServer(
      Effect.gen(function* () {
        const [id, other] = yield* Effect.all([project, project]);
        yield* save(other, at("a", "k", "1"));
        yield* save(id, at("", "draft", "1"));
        yield* save(id, at("a", "first", "1"));
        const many = Array.from({ length: MAX_VIEWS - 2 }, (_, index) => at("a", `k${index}`, "1"));
        yield* save(id, ...many);
        const full = yield* all(id);
        yield* save(id, at("a", "one more", "1"));
        const found = { full, more: yield* all(id), other: yield* all(other) };
        expect(found.full.size).toBe(MAX_VIEWS);
        expect(found.more.size).toBe(MAX_VIEWS);
        expect(["a first", "a one more", " draft"].map((key) => found.more.has(key))).toEqual([false, true, true]);
        expect(found.other.size).toBe(1);
      }),
    ),
  );

  it.effect("holds a limited size, and lets go of those changed longest ago", () =>
    onServer(
      Effect.gen(function* () {
        const quarter = "x".repeat(MAX_VIEWS_SIZE / 4);
        const id = yield* project;
        for (const key of ["1", "2", "3", "4", "5"]) {
          yield* save(id, at("a", key, quarter));
        }
        const kept = [...(yield* all(id)).keys()].toSorted();
        expect(kept).toEqual(["a 2", "a 3", "a 4", "a 5"]);
      }),
    ),
  );

  it.effect("opens also with a value that is longer than one that may be sent now", () =>
    onServer(
      Effect.gen(function* () {
        const long = at("a", "k", "x".repeat(MAX_VIEW + 1));
        const id = yield* project;
        yield* save(id, long);
        const told = [...(yield* all(id)).values()];
        // As the app gets it.
        yield* encodeNews({ isAll: true, at: 1, values: [long] });
        expect(told).toEqual([long.value]);
        expect(canBeSaved(long)).toBe(false);
      }),
    ),
  );

  it.effect("goes on with a draft while nobody else has written there, whichever of its own saves came last", () =>
    onServer(
      Effect.gen(function* () {
        const id = yield* project;
        const first = yield* saveKnowing(id, '"a"', [null]);
        const second = yield* saveKnowing(id, '"ab"', [null, '"a"']);
        // The same once more, as its answer was lost.
        const again = yield* saveKnowing(id, '"ab"', [null, '"a"']);
        const found = [first, second, again];
        expect(found).toEqual([
          { told: [], there: ['"a"'] },
          { told: [], there: ['"ab"'] },
          { told: [], there: ['"ab"'] },
        ]);
      }),
    ),
  );

  it.effect("keeps both drafts that were written in two places, and the one that the person sees stays", () =>
    onServer(
      Effect.gen(function* () {
        const id = yield* project;
        yield* save(id, draft('"theirs"'));
        const staying = yield* saveKnowing(id, '"mine"', [null]);
        const again = yield* saveKnowing(id, '"mine"', [null]);
        const leaving = yield* saveKnowing(id, '"late"', [null], true);
        const found = { staying, again, leaving };
        expect(found.staying).toEqual({ told: [others("theirs")], there: ['"mine"', '["theirs"]'] });
        expect(found.again).toEqual({ told: [], there: ['"mine"', '["theirs"]'] });
        expect(found.leaving).toEqual({
          told: [draft('"mine"'), others("theirs", "late")],
          there: ['"mine"', '["theirs","late"]'],
        });
      }),
    ),
  );

  it.effect("adds what was written elsewhere to the others that the page sends together with its draft", () =>
    onServer(
      Effect.gen(function* () {
        const id = yield* project;
        yield* save(id, draft('"theirs"'));
        const mine = { ...draft('"mine"'), known: [markOf(null)] };
        const { otherwise: told } = yield* (yield* Views).save(id, "one", [mine, others("kept"), at("a", "k", "1")]);
        const found = { told, there: yield* all(id) };
        expect(found).toEqual({
          told: [others("kept", "theirs")],
          there: new Map([
            [" draft/a", '"mine"'],
            [" other/draft/a", '["kept","theirs"]'],
            ["a k", "1"],
          ]),
        });
      }),
    ),
  );

  it.effect("does not bring a draft back in silence that was sent elsewhere", () =>
    onServer(
      Effect.gen(function* () {
        const [one, other] = yield* Effect.all([project, project]);
        const leaving = yield* saveKnowing(one, '"old"', ['"older"'], true);
        // A message is sent here, while more was written of it elsewhere.
        yield* save(other, draft('"more"'));
        const sent = yield* saveKnowing(other, null, ['"some"']);
        const found = { leaving, sent };
        expect(found.leaving).toEqual({ told: [draft(null), others("old")], there: ['["old"]'] });
        expect(found.sent).toEqual({ told: [others("more")], there: ['["more"]'] });
      }),
    ),
  );
});
