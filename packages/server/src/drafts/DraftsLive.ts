import { query } from "@loft/database/statements";
import { makeAtomically, orDieAway } from "@loft/database/Store";
import type { DraftId, DraftValue } from "@loft/domain/Draft";
import type { PageId } from "@loft/domain/View";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";

import { makeBoard } from "../changes/board.ts";
import { makeNumbers } from "../changes/numbers.ts";
import { watchValues } from "../changes/watchValues.ts";
import { Drafts } from "./Drafts.ts";
import { DraftStore } from "./DraftStore.ts";
import { DraftStoreLive } from "./DraftStoreLive.ts";
import { settled } from "./settled.ts";
import type { Kept, Said } from "./settled.ts";

/** So long the person may still take back that it was removed, and its files are there. */
const KEPT_REMOVED = Duration.days(30);

interface Saved {
  readonly at: number;
  readonly page: PageId;
  readonly values: ReadonlyArray<DraftValue>;
}
type Named = Pick<DraftValue, "id" | "kind">;

const NOTHING: Kept = { value: null, others: null };
const idOf = ({ id, isOthers }: Pick<DraftValue, "id" | "isOthers">) => `${id} ${isOthers}`;

/** What a draft has now, of what it did not have. */
const changesOf = ({ id, kind }: Named, before: Kept, { value, others }: Kept): ReadonlyArray<DraftValue> => [
  ...(value === before.value ? [] : [{ id, kind, isOthers: false, value }]),
  ...(others === before.others ? [] : [{ id, kind, isOthers: true, value: others }]),
];

export const makeDrafts = Effect.fn("makeDrafts")(function* () {
  const store = yield* DraftStore;
  const atomically = yield* makeAtomically;
  const saved = makeBoard<Saved>();
  const numbers = makeNumbers();
  // A page may send a value again before the last one is stored, and the later one has to win.
  const inTurn = yield* Semaphore.make(1);

  const all = Effect.map(query(store.all), (found) => found.flatMap((one) => changesOf(one, NOTHING, one)));

  return Drafts.of({
    watch: (page) => watchValues(saved, numbers, all, idOf, (news) => (news.page === page ? [] : news.values)),
    save: Effect.fn("Drafts.save")(function* (page, values, isLast = false) {
      const said = new Map<DraftId, { readonly named: Named; said: Said }>();
      for (const { id, kind, isOthers, ...one } of values) {
        const before = said.get(id)?.said;
        said.set(id, { named: { id, kind }, said: { ...before, [isOthers ? "others" : "value"]: one } });
      }
      const settle = Effect.gen(function* () {
        const found = yield* store.locked([...said.keys()]);
        const there = new Map(found.map((one) => [one.id, one]));
        const news: Array<DraftValue> = [];
        const otherwise: Array<DraftValue> = [];
        for (const [id, one] of said) {
          const now = there.get(id) ?? NOTHING;
          const next = settled(now, one.said, isLast);
          const changes = changesOf(one.named, now, next);
          if (changes.length > 0) {
            yield* next.value === null
              ? store.remove(id)
              : store.put({ ...one.named, value: next.value, others: next.others });
          }
          news.push(...changes);
          const sent = {
            value: one.said.value === undefined ? now.value : one.said.value.value,
            others: one.said.others === undefined ? now.others : one.said.others.value,
          };
          otherwise.push(...changesOf(one.named, sent, next));
        }
        return { news, otherwise };
      });
      return yield* settle.pipe(
        atomically,
        orDieAway,
        Effect.zip(numbers.next),
        Effect.tap(([{ news }, at]) => saved.tell({ at, page, values: news })),
        Effect.map(([{ otherwise }, at]) => ({ at, otherwise })),
        inTurn.withPermits(1),
      );
    }),
    forgetPlugin: (id) => query(store.forgetPlugin(id)),
    tidy: query(store.forgetRemoved(KEPT_REMOVED)),
  });
});

/** With a look for what can be forgotten, at the start and then every hour. */
export const DraftsLive = Layer.effect(
  Drafts,
  Effect.tap(makeDrafts(), ({ tidy }) =>
    tidy.pipe(
      Effect.catchCause((cause) => Effect.logError("Drafts that were removed long ago were not forgotten", cause)),
      Effect.repeat(Schedule.spaced(Duration.hours(1))),
      Effect.forkScoped,
    ),
  ),
).pipe(Layer.provide(DraftStoreLive));
