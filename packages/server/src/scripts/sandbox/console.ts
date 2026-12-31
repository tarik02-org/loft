import type { Given } from "./given.ts";

/** `fullConsole`, by which `explain.ts` asks for it. */
export function installConsole({ asText, install }: Given) {
  /** `console` as the sandbox makes it, which cannot be changed, with what it lacks. */
  const fullConsole = (made: { readonly log: (...values: ReadonlyArray<unknown>) => void }) => ({
    ...made,
    dir: (value: unknown) => made.log(value),
    table: (rows: unknown, only?: ReadonlyArray<string>) => {
      if (typeof rows !== "object" || rows === null) {
        made.log(rows);
        return;
      }
      const lines = Object.entries(rows).map(([index, row]) => ({
        index,
        cells: new Map<string, unknown>(
          typeof row === "object" && row !== null ? Object.entries(row) : [["value", row]],
        ),
      }));
      const columns = only ?? [...new Set(lines.flatMap(({ cells }) => [...cells.keys()]))];
      const table = lines.map(({ index, cells }) =>
        [index].concat(columns.map((column) => (cells.has(column) ? asText(cells.get(column)) : ""))),
      );
      made.log([["(index)", ...columns], ...table].map((cells) => cells.join("\t")).join("\n"));
    },
  });

  install({ fullConsole });
}
