import { arranged, moved, stepped } from "@loft/domain/Glance";
import type { Target } from "@loft/domain/Glance";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

/** Always in sight, behind "Show more", or nowhere in the sidebar. The search finds it in any case. */
export const RowPlace = Schema.Literals(["shown", "more", "hidden"]);
export type RowPlace = typeof RowPlace.Type;

/** What a person has made of the rows. Those whose plugin is off stay in it. */
export const ArrangedRows = Schema.Struct({
  /** Empty as long as it is the default. Rows that it does not name stand beside their default neighbors. */
  order: Schema.Array(Schema.String),
  /** Of those that are elsewhere than by default. */
  places: Schema.Record(Schema.String, RowPlace),
});
export type ArrangedRows = typeof ArrangedRows.Type;

export const DEFAULT_ROWS: ArrangedRows = { order: [], places: {} };
export const areDefault = ({ order, places }: ArrangedRows): boolean =>
  order.length === 0 && Record.isEmptyRecord(places);

/** A row as it is by default: a lower `order` is further up. */
export interface PlacedRow {
  readonly id: string;
  readonly order: number;
  readonly place: RowPlace;
}

const blocksOf = ({ order }: ArrangedRows) => ({ order, hidden: [] });

/** All of them from the top, each where the person has it. */
export const rowsAsArranged = <Row extends PlacedRow>(
  rows: ReadonlyArray<Row>,
  arrangement: ArrangedRows,
): Readonly<Record<RowPlace, ReadonlyArray<Row>>> => {
  const all = Map.groupBy(
    arranged(rows, blocksOf(arrangement)).map(({ block }) => block),
    ({ id, place }) => arrangement.places[id] ?? place,
  );
  return { shown: all.get("shown") ?? [], more: all.get("more") ?? [], hidden: all.get("hidden") ?? [] };
};

export const withPlace = (arrangement: ArrangedRows, { id, place }: PlacedRow, next: RowPlace): ArrangedRows => ({
  ...arrangement,
  places: next === place ? Record.remove(arrangement.places, id) : { ...arrangement.places, [id]: next },
});

/** Stands among the rows for what is between those that are always in sight and the others. No row is called so. */
export const SHOW_MORE = "more";

/** Those that are not always in sight, in one order: a hidden one is drawn among them while somebody is on its page. */
export const rowsBehind = <Row extends PlacedRow>(
  rows: ReadonlyArray<Row>,
  arrangement: ArrangedRows,
): ReadonlyArray<Row> =>
  arranged(rows, blocksOf(arrangement)).flatMap(({ block }) =>
    (arrangement.places[block.id] ?? block.place) === "shown" ? [] : [block],
  );

/** Puts a row where it was dropped: beside another one, or right before or behind "Show more". */
export function rowDropped(
  rows: ReadonlyArray<PlacedRow>,
  arrangement: ArrangedRows,
  id: string,
  target: Target,
): ArrangedRows {
  const row = rows.find((one) => one.id === id);
  const { shown } = rowsAsArranged(rows, arrangement);
  const behind = rowsBehind(rows, arrangement);
  const isAtBorder = target.id === SHOW_MORE;
  const beside = isAtBorder ? (target.after ? behind[0] : shown.at(-1)) : rows.find((one) => one.id === target.id);
  if (row === undefined || (beside === undefined && !isAtBorder)) {
    return arrangement;
  }
  const isBehind = isAtBorder ? target.after : behind.some((one) => one.id === target.id);
  const placed = withPlace(arrangement, row, isBehind ? "more" : "shown");
  if (beside === undefined) {
    return placed;
  }
  const next = { id: beside.id, after: isAtBorder ? !target.after : target.after };
  return { ...placed, order: moved(rows, blocksOf(arrangement), id, next).order };
}

/** Puts a row past its neighbor among these, which are those in the same place without it; nothing where there is none. */
export function rowStepped(
  rows: ReadonlyArray<PlacedRow>,
  arrangement: ArrangedRows,
  id: string,
  by: 1 | -1,
  seen?: ReadonlyArray<string>,
): ArrangedRows | undefined {
  const among = (
    seen === undefined
      ? Object.values(rowsAsArranged(rows, arrangement)).map((own) => own.map((row) => row.id))
      : [seen]
  ).find((ids) => ids.includes(id));
  return among?.[among.indexOf(id) + by] === undefined
    ? undefined
    : { ...arrangement, order: stepped(rows, blocksOf(arrangement), id, { by, among }).order };
}
