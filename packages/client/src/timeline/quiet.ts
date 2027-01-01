import type * as Arr from "effect/Array";

import { newsOf } from "#/timeline/pluginNews.ts";
import type { Expanded, News, Row } from "#/timeline/row.ts";
import * as RowId from "#/timeline/rowId.ts";

// Turns in which an agent was only woken and had nothing to tell. What woke it is a row, and what it did is behind that.

/** Such a turn, until what is before it is known. */
export interface QuietTurn {
  readonly kind: "quiet";
  /** What the agent did, all of it in sight, and none where it only looked. */
  readonly rows: () => ReadonlyArray<Row>;
  /** The IDs of what is in them. */
  readonly holds: ReadonlyArray<string>;
  /** As any other turn, for one that nothing in sight has woken; none where only a silence did, and nothing came of it. */
  readonly usual: () => ReadonlyArray<Row>;
}

const isNews = (row: Row | QuietTurn): row is News =>
  row.kind === "plugin" || row.kind === "woken" || (row.kind === "report" && !row.standalone);
const aboutOf = (row: News): string => (row.kind === "plugin" ? newsOf(row.content) : undefined) ?? row.id;

/** What came of one thing, and what the agent did then: turn by turn, and nothing for one that is with another thing. */
interface OfOne {
  readonly all: Arr.NonEmptyArray<News>;
  readonly steps: Array<{ readonly came: Array<News>; did?: QuietTurn }>;
}

function rowsOfOne({ all, steps }: OfOne, expanded: Expanded, hasEvents: boolean): ReadonlyArray<Row> {
  const [first, ...later] = all;
  const held = steps.flatMap(({ did }) => did?.holds ?? []);
  const isAlone = later.length === 0;
  const isOpen = all.some(({ id }) => expanded.has(id));
  if (!hasEvents && !isOpen) {
    return [];
  }
  if (isAlone && held.length === 0) {
    return [first];
  }
  const news: Row = {
    kind: "news",
    id: RowId.news(first.id),
    all,
    expanded: isOpen,
    holds: [...all.map(({ id }) => id), ...held],
    opens: first.id,
  };
  // Those that no plugin tells of say all of it themselves.
  let previous: News | undefined;
  const told = (row: News): ReadonlyArray<Row> => {
    const before = previous;
    previous = row;
    return row.kind === "plugin"
      ? [{ kind: "told", id: row.id, of: row, before: before?.kind === "plugin" ? before : undefined, isAlone }]
      : [];
  };
  return isOpen
    ? [news, ...steps.flatMap((step) => [...step.came.flatMap(told), ...(step.did?.rows() ?? [])])]
    : [news];
}

/**
 * With quiet turns that follow each other as one: all that woke the agent, each thing once and where it came first, so
 * that nothing moves as more comes. What woke it for a turn that goes on, or has something to tell, stays with that.
 * Without `hasEvents` there are only those that somebody was led to.
 */
export function withQuiet(
  rows: ReadonlyArray<Row | QuietTurn>,
  expanded: Expanded,
  hasEvents: boolean,
): ReadonlyArray<Row> {
  const all: Array<Row> = [];
  let things = new Map<string, OfOne>();
  let last: OfOne | undefined;
  /** What came since the last turn. */
  let came: Array<News> = [];
  const close = () => {
    all.push(...[...things.values()].flatMap((one) => rowsOfOne(one, expanded, hasEvents)), ...came);
    [things, last, came] = [new Map(), undefined, []];
  };
  for (const row of rows) {
    if (isNews(row)) {
      came.push(row);
      continue;
    }
    if (row.kind !== "quiet") {
      close();
      all.push(row);
      continue;
    }
    const steps = new Map<OfOne, OfOne["steps"][number]>();
    for (const one of came) {
      const about = aboutOf(one);
      last = things.get(about);
      if (last === undefined) {
        last = { all: [one], steps: [] };
        things.set(about, last);
      } else {
        last.all.push(one);
      }
      const step = steps.get(last) ?? { came: [] };
      step.came.push(one);
      if (!steps.has(last)) {
        steps.set(last, step);
        last.steps.push(step);
      }
    }
    came = [];
    if (last === undefined) {
      all.push(...row.usual());
      continue;
    }
    // What woke it last has what it did, and nothing new may have: then it goes on with that.
    const step = steps.get(last);
    if (step === undefined) {
      last.steps.push({ came: [], did: row });
    } else {
      step.did = row;
    }
  }
  close();
  return all;
}
