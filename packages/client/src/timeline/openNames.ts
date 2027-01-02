import type { Row, Work } from "#/timeline/row.ts";
import * as RowId from "#/timeline/rowId.ts";

/** A call, and who allowed it. */
const ofWork = ({ id, answered = [] }: Work): ReadonlyArray<string> => [id, ...answered.map((one) => one.id)];

/** The IDs of what a row shows: its own, and of what is in it. */
export const idsIn = (row: Row): ReadonlyArray<string> =>
  row.kind === "work"
    ? ofWork(row.work)
    : row.kind === "work-group"
      ? [row.id, ...row.works.flatMap(ofWork)]
      : row.kind === "subagents"
        ? [row.id, ...row.subagents.map(({ id }) => id)]
        : row.kind === "news"
          ? [row.id, ...row.all.map(({ id }) => id)]
          : row.kind === "user" && row.mail !== undefined
            ? [row.id, ...row.mail.answers.map(({ id }) => id)]
            : [row.id];

/** Says of each row which of the names that are open are its own: they begin with an ID in it. */
export function openIn(names: ReadonlySet<string>): (row: Row) => string {
  const byStart = new Map<string, Array<string>>();
  for (const name of names) {
    for (const start of RowId.startsOf(name)) {
      const same = byStart.get(start);
      if (same === undefined) {
        byStart.set(start, [name]);
      } else {
        same.push(name);
      }
    }
  }
  return (row) => [...new Set(idsIn(row).flatMap((id) => byStart.get(id) ?? []))].join("\n");
}

/** Closes what woke an agent, whichever of it was opened, or opens it. */
export function toggleNews(
  { has, toggle }: { readonly has: (name: string) => boolean; readonly toggle: (name: string) => void },
  all: ReadonlyArray<Pick<Row, "id">>,
): void {
  const opened = all.filter(({ id }) => has(id));
  for (const { id } of opened.length === 0 ? all.slice(0, 1) : opened) {
    toggle(id);
  }
}
