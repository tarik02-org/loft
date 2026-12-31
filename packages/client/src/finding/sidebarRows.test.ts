import { expect, it } from "vite-plus/test";

import {
  areDefault,
  DEFAULT_ROWS,
  rowDropped,
  rowsAsArranged,
  rowStepped,
  SHOW_MORE,
  withPlace,
} from "./sidebarRows.ts";
import type { ArrangedRows, PlacedRow, RowPlace } from "./sidebarRows.ts";

const row = (id: string, order: number, place: RowPlace = "shown"): PlacedRow => ({ id, order, place });
const [projects, pulls, environments] = [row("projects", 100), row("pulls", 200), row("environments", 400)];
const [contacts, usage] = [row("contacts", 500, "more"), row("usage", 700, "more")];
const ROWS = [usage, environments, projects, contacts, pulls];

const read = (arrangement: ArrangedRows | undefined, rows: ReadonlyArray<PlacedRow> = ROWS) => {
  const { shown, more, hidden } = rowsAsArranged(rows, arrangement ?? DEFAULT_ROWS);
  return [shown, more, hidden].map((own) => own.map(({ id }) => id).join(" ")).join(" | ");
};

it("puts a row where the person wants it, and forgets that once it is where it was", () => {
  expect(read(DEFAULT_ROWS)).toBe("projects pulls environments | contacts usage | ");
  const hidden = withPlace(DEFAULT_ROWS, pulls, "hidden");
  expect(read(hidden)).toBe("projects environments | contacts usage | pulls");
  expect(read(withPlace(hidden, contacts, "shown"))).toBe("projects environments contacts | usage | pulls");
  expect(areDefault(withPlace(hidden, pulls, "shown"))).toBe(true);
});

it("moves a row among those that stand with it, past what is elsewhere", () => {
  const without = withPlace(DEFAULT_ROWS, pulls, "more");
  const up = rowStepped(ROWS, without, "environments", -1);
  expect(read(up)).toBe("environments projects | pulls contacts usage | ");
  expect(rowStepped(ROWS, without, "projects", -1)).toBeUndefined();
  expect(rowStepped(ROWS, without, "environments", 1)).toBeUndefined();
});

it("puts a row past only those that somebody names", () => {
  const seen = ["projects", "environments"];
  expect(read(rowStepped(ROWS, DEFAULT_ROWS, "environments", -1, seen))).toBe(
    "environments projects pulls | contacts usage | ",
  );
  expect(rowStepped(ROWS, DEFAULT_ROWS, "pulls", -1, seen)).toBeUndefined();
});

const dropped = (id: string, target: string, after: boolean, arrangement = DEFAULT_ROWS) =>
  rowDropped(ROWS, arrangement, id, { id: target, after });

it("puts a row that is dragged beside another one, and where that is", () => {
  expect(read(dropped("projects", "environments", true))).toBe("pulls environments projects | contacts usage | ");
  expect(read(dropped("projects", "contacts", true))).toBe("pulls environments | contacts projects usage | ");
  expect(read(dropped("usage", "pulls", false))).toBe("projects usage pulls environments | contacts | ");
  expect(dropped("contacts", "nowhere", true)).toEqual(DEFAULT_ROWS);
});

it("puts a row over “Show more” at the border of what is behind that", () => {
  expect(read(dropped("projects", SHOW_MORE, true))).toBe("pulls environments | projects contacts usage | ");
  expect(read(dropped("usage", SHOW_MORE, false))).toBe("projects pulls environments usage | contacts | ");
  const none = [projects, pulls, environments].reduce((all, one) => withPlace(all, one, "more"), DEFAULT_ROWS);
  expect(read(dropped("contacts", SHOW_MORE, false, none))).toBe("contacts | projects pulls environments usage | ");
  // Back where it was, nothing is kept of it.
  expect(areDefault(dropped("environments", SHOW_MORE, false, dropped("environments", SHOW_MORE, true)))).toBe(true);
});

it("brings a hidden row back beside where it is dropped, and puts none away beside a hidden one", () => {
  const hidden = withPlace(DEFAULT_ROWS, pulls, "hidden");
  expect(read(dropped("pulls", "projects", false, hidden))).toBe("pulls projects environments | contacts usage | ");
  expect(read(dropped("pulls", "usage", true, hidden))).toBe("projects environments | contacts usage pulls | ");
  expect(read(dropped("projects", "pulls", true, hidden))).toBe("environments | projects contacts usage | pulls");
});

it("keeps the place of a row whose plugin is away, and has a new one beside its default neighbor", () => {
  const first = rowStepped(ROWS, withPlace(DEFAULT_ROWS, usage, "shown"), "pulls", -1);
  expect(read(first)).toBe("pulls projects environments usage | contacts | ");
  expect(read(first, [environments, projects, contacts])).toBe("projects environments | contacts | ");
  const issues = row("issues", 300);
  const reports = row("reports", 900, "more");
  expect(read(first, [...ROWS, issues, reports])).toBe(
    "pulls issues projects environments usage | contacts reports | ",
  );
});
