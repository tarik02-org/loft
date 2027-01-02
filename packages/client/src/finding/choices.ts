import type { InProject } from "@loft/plugin/client/services";
import type { Reason } from "@loft/utils/Reason";
import * as SearchWords from "@loft/utils/SearchWords";
import type * as Effect from "effect/Effect";
import type { ReactNode } from "react";

/** A `Choice` of a plugin, or one of the app. Those of the app may fail: the menu stays then, and says why. */
export interface Offered {
  readonly id: string;
  readonly title: string;
  readonly icon?: ReactNode;
  readonly detail?: string | undefined;
  readonly group?: string;
  readonly words?: string;
  readonly isMore?: boolean;
  readonly isTyped?: boolean;
  readonly isAll?: boolean;
  readonly run: Effect.Effect<unknown, Reason, InProject>;
}

/** A kind of tab that "+" opens. */
export interface Kind {
  readonly id: string;
  /** What it stands under among the others, until something is searched. */
  readonly part?: "New" | "Tools" | "Recent";
  readonly title: string;
  readonly icon: ReactNode;
  /** At its end, such as its keys. */
  readonly detail?: string | undefined;
  /** What there is of it. With one or none, the kind is all there is to choose. */
  readonly choices: ReadonlyArray<Offered>;
  /** Whether there may be more, which were not asked for yet or are on their way. */
  readonly isComing?: boolean;
  /** What most people want of it. */
  readonly run: Offered["run"];
  /** Whether nothing in it is what most people want: then a press only shows what there is. */
  readonly isList?: boolean;
}

/** Something to choose now: a kind, or something of one. */
export interface Row {
  readonly key: string;
  readonly kind: Kind;
  readonly choice: Offered | undefined;
  /** What stands above it, where that is another one than above the row before. */
  readonly heading: string | undefined;
}

/** How many a kind shows beside others, and on its own page. */
const EACH = 5;
const ON_PAGE = 50;

/** Whether there is something to choose in it, beside it or on a page of its own. */
export const hasPage = ({ choices, isComing = false }: Kind): boolean => choices.length > 1 || isComing;

/** Those that fit, by their titles the best first. */
function found(choices: ReadonlyArray<Offered>, query: string, within: string): ReadonlyArray<Offered> {
  const words = SearchWords.of(query);
  const fitting = choices.filter(
    ({ isTyped, isMore, title, group = "", detail = "", words: more = "" }) =>
      isTyped !== true &&
      (words.length > 0 || isMore !== true) &&
      SearchWords.areIn(`${within} ${group} ${title} ${detail} ${more}`, words),
  );
  return SearchWords.byRank(fitting, query, ({ title }) => title);
}

/** The rows for what is typed: of all kinds and what is in them, or of the one whose page is open. */
export function rowsOf(kinds: ReadonlyArray<Kind>, page: string | undefined, query: string): ReadonlyArray<Row> {
  const rows: Array<Row> = [];
  let last: string | undefined;
  const add = (kind: Kind, choice: Offered | undefined, heading: string | undefined) => {
    rows.push({
      key: `${kind.id} ${choice?.id ?? ""}`,
      kind,
      choice,
      heading: heading === last ? undefined : heading,
    });
    last = heading;
  };
  const typed = (kind: Kind) => kind.choices.filter(({ isTyped }) => isTyped === true);
  const open = kinds.find(({ id }) => id === page);
  if (open !== undefined) {
    const own = found(open.choices, query, "").slice(0, ON_PAGE);
    // By their headings, in the order in which these come, or one would be there twice.
    for (const [group, choices] of Map.groupBy(own, (choice) => choice.group)) {
      for (const choice of choices) {
        add(open, choice, group);
      }
    }
    for (const choice of typed(open)) {
      add(open, choice, choice.group);
    }
  } else if (SearchWords.of(query).length === 0) {
    for (const kind of kinds) {
      add(kind, undefined, kind.part);
    }
  } else {
    const named = kinds.filter(({ title }) => SearchWords.areIn(title, SearchWords.of(query)));
    for (const kind of named) {
      add(kind, undefined, undefined);
    }
    for (const kind of kinds.filter(hasPage)) {
      const others = kind.choices.filter(({ isAll }) => isAll !== true || !named.includes(kind));
      for (const choice of found(others, query, kind.title).slice(0, EACH)) {
        add(kind, choice, kind.title);
      }
    }
    for (const kind of kinds) {
      for (const choice of typed(kind)) {
        add(kind, choice, kind.title);
      }
    }
  }
  return rows;
}
