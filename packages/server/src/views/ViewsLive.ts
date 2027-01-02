import * as JsonText from "@loft/utils/JsonText";
import { NotFound } from "@loft/domain/error";
import {
  markOf,
  MAX_VIEWS,
  MAX_VIEWS_SIZE,
  othersIn,
  othersOf,
  textOfOthers,
  ViewValue,
  withOther,
} from "@loft/domain/View";
import type { PageId, SaveViewValue, ViewOwner } from "@loft/domain/View";
import type { PluginId } from "@loft/domain/Plugin";
import { atomically, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { rows, uuid } from "@loft/database/Store";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import { makeBoard } from "../changes/board.ts";
import { makeNumbers } from "../changes/numbers.ts";
import { watchValues } from "../changes/watchValues.ts";
import { Views } from "./Views.ts";

/** Somebody may open a closed tab again, and find it as it was. */
const KEPT_CLOSED = Duration.days(30);

interface Saved {
  readonly at: number;
  readonly owner: ViewOwner;
  readonly page: PageId;
  readonly values: ReadonlyArray<ViewValue>;
}

const asValues = rows(ViewValue);
const idOf = ({ tab, key }: Pick<ViewValue, "tab" | "key">): string => JsonText.of([tab, key]);

export const makeViews = Effect.fn("makeViews")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const saved = makeBoard<Saved>();
  const numbers = makeNumbers();
  // A page may send a value again before the last one is stored, and the later one has to win.
  const inTurn = yield* Semaphore.make(1);

  const mustExist = Effect.fnUntraced(function* (owner: ViewOwner) {
    // It stays until the values are written.
    const found = yield* query(sql`SELECT 1 FROM projects WHERE id = ${uuid(owner)} FOR KEY SHARE`);
    return owner === null || found.length > 0 ? undefined : yield* new NotFound({ entity: "Project", id: owner });
  });

  const read = Effect.fnUntraced(function* (owner: ViewOwner) {
    yield* mustExist(owner);
    return yield* sql`
      SELECT tab, key, value FROM views WHERE project_id IS NOT DISTINCT FROM ${owner}::uuid
    `.pipe(asValues, query);
  });

  /** What is to be stored, and what is otherwise than the page has it: drafts that were written elsewhere too. */
  const settle = Effect.fnUntraced(function* (owner: ViewOwner, values: ReadonlyArray<SaveViewValue>, isLast: boolean) {
    const drafts = values.filter(({ known }) => known !== undefined);
    if (drafts.length === 0) {
      return { stored: values, changed: [] };
    }
    const keys = drafts.flatMap(({ key }) => [key, othersOf(key)]);
    const found = yield* sql`
      SELECT tab, key, value FROM views
      WHERE project_id IS NOT DISTINCT FROM ${owner}::uuid AND key = ANY(${keys}::text[])
      FOR UPDATE
    `.pipe(asValues, query);
    const there = new Map(found.map((one) => [idOf(one), one.value]));
    // One for each address: a page may send a draft together with the others there are of it.
    const stored = new Map(values.map(({ tab, key, value }) => [idOf({ tab, key }), { tab, key, value }]));
    const changed = new Map<string, ViewValue>();
    for (const { tab, key, value, known } of drafts) {
      const current = there.get(idOf({ tab, key })) ?? null;
      const isOfOthers = known?.includes(markOf(current)) === false && current !== value;
      const other = isLast ? value : current;
      if (isOfOthers && isLast) {
        stored.delete(idOf({ tab, key }));
        changed.set(idOf({ tab, key }), { tab, key, value: current });
      }
      if (isOfOthers && other !== null) {
        const at = { tab, key: othersOf(key) };
        const before = (stored.get(idOf(at)) ?? { value: there.get(idOf(at)) ?? null }).value;
        const others = { ...at, value: textOfOthers(withOther(othersIn(before), other)) };
        stored.set(idOf(at), others);
        changed.set(idOf(at), others);
      }
    }
    return { stored: [...stored.values()], changed: [...changed.values()] };
  });

  const write = Effect.fnUntraced(function* (owner: ViewOwner, values: ReadonlyArray<ViewValue>) {
    yield* mustExist(owner);
    const columns = (of: ReadonlyArray<ViewValue>) =>
      sql`unnest(${of.map(({ tab }) => tab)}::text[], ${of.map(({ key }) => key)}::text[])`;
    const gone = values.filter(({ value }) => value === null);
    if (gone.length > 0) {
      yield* query(sql`
        DELETE FROM views v USING ${columns(gone)} AS g (tab, key)
        WHERE v.project_id IS NOT DISTINCT FROM ${owner}::uuid AND v.tab = g.tab AND v.key = g.key
      `);
    }
    const kept = values.flatMap(({ tab, key, value }) => (value === null ? [] : [{ tab, key, value }]));
    if (kept.length === 0) {
      return;
    }
    yield* query(sql`
      INSERT INTO views (project_id, tab, key, value, changed_at)
      SELECT ${owner}::uuid, k.tab, k.key, k.value, ${yield* now} FROM unnest(
        ${kept.map(({ tab }) => tab)}::text[], ${kept.map(({ key }) => key)}::text[],
        ${kept.map(({ value }) => value)}::text[]
      ) AS k (tab, key, value)
      ON CONFLICT (project_id, tab, key) DO UPDATE SET value = excluded.value, changed_at = excluded.changed_at, left_at = NULL
    `);
    // What is in no tab are drafts and choices, which nobody finds again by scrolling: they go last.
    yield* query(sql`
      DELETE FROM views WHERE id IN (
        SELECT id FROM (
          SELECT id, row_number() OVER newest AS place, sum(octet_length(value)) OVER newest AS size
          FROM views WHERE project_id IS NOT DISTINCT FROM ${owner}::uuid
          WINDOW newest AS (ORDER BY tab = '' DESC, left_at IS NULL DESC, changed_at DESC, id DESC)
        ) AS ranked WHERE place > ${MAX_VIEWS} OR size > ${MAX_VIEWS_SIZE}
      )
    `);
  });

  const watch = (owner: ViewOwner, page: PageId) =>
    watchValues(saved, numbers, read(owner), idOf, (news) =>
      news.owner === owner && news.page !== page ? news.values : [],
    );

  const save = Effect.fn("Views.save")(function* (
    owner: ViewOwner,
    page: PageId,
    values: ReadonlyArray<SaveViewValue>,
    isLast = false,
  ) {
    const last = [...new Map(values.map((value) => [idOf(value), value])).values()];
    return yield* settle(owner, last, isLast).pipe(
      Effect.tap(({ stored }) => write(owner, stored)),
      atomically,
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.zip(numbers.next),
      Effect.tap(([{ stored }, at]) => saved.tell({ at, owner, page, values: stored })),
      Effect.map(([{ changed }, at]) => ({ at, otherwise: changed })),
      inTurn.withPermits(1),
    );
  });

  const forgetPlugin = Effect.fn("Views.forgetPlugin")(function* (id: PluginId) {
    yield* query(sql`DELETE FROM views WHERE project_id IS NULL AND starts_with(key, ${`${id}/`})`);
  });

  const tidy = Effect.gen(function* () {
    const time = yield* now;
    // The app's layout has its tabs in `panels`, by their IDs: `Arranged` sees to it.
    yield* query(sql`
      UPDATE views v SET left_at = CASE WHEN o.is_open THEN NULL ELSE ${time} END
      FROM (
        SELECT v.id, coalesce(w.layout -> 'panels' ? v.tab, false) AS is_open
        FROM views v JOIN projects w ON w.id = v.project_id WHERE v.tab <> ''
      ) AS o
      WHERE o.id = v.id AND o.is_open <> (v.left_at IS NULL)
    `);
    yield* query(sql`
      DELETE FROM views WHERE left_at < ${time} - make_interval(secs => ${Duration.toSeconds(KEPT_CLOSED)})
    `);
  });

  return Views.of({ watch, save, forgetPlugin, tidy });
});

/** With a look for what can be forgotten, at the start and then every hour. */
export const ViewsLive = Layer.effect(
  Views,
  Effect.tap(makeViews(), ({ tidy }) =>
    tidy.pipe(
      // BOUNDARY: The next sweep must still reclaim closed views if this cleanup crashes.
      Effect.catchCause((cause) => Effect.logError("What belongs to closed tabs was not forgotten", cause)),
      Effect.repeat(Schedule.spaced(Duration.hours(1))),
      Effect.forkScoped,
    ),
  ),
);
