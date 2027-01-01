import { mentionHref } from "@loft/domain/Mention";
import type { ThreadId } from "@loft/domain/Thread";
import * as Schema from "effect/Schema";

import { Reviewed, itemKey } from "../contract/Forge.ts";
import type { ItemRef } from "../contract/Forge.ts";
import type { StoredLink } from "./LinkStore.ts";
import { endOf, PassiveEvent, Seen } from "./news.ts";
import type { Who } from "./news.ts";

/** How something was as an agent was told last, of what is news. */
const Standing = Schema.Struct({
  state: Schema.Literals(["open", "merged", "closed"]),
  passive: Seen.fields.passive,
  /** What its checks came to last: that they run is no news. */
  checked: Schema.optionalKey(Schema.Literals(["passing", "failing"])),
  reviewed: Schema.optionalKey(Reviewed),
  hasConflicts: Schema.optionalKey(Schema.Literal(true)),
});
type Standing = typeof Standing.Type;
/** By `itemKey`. */
export const Standings = Schema.Record(Schema.String, Standing);
export type Standings = typeof Standings.Type;

/** The one that matters most first. */
const WHAT = {
  merged: "Merged",
  closed: "Closed",
  reopened: "Opened again",
  failing: "Checks failed",
  conflicts: "In conflict with the branch it goes into",
  changesRequested: "Changes requested",
  approved: "Approved",
  passing: "Checks passed",
  comments: "New comment",
  reviews: "New review",
  status: "Status changed",
  assignees: "Assignees changed",
} as const;
type What = keyof typeof WHAT;

export interface News {
  readonly ref: ItemRef;
  readonly what: What;
  readonly who?: Who | undefined;
}

type Known = StoredLink & { readonly glance: NonNullable<StoredLink["glance"]> };
export const isSeen = (row: StoredLink): row is Known => row.glance !== null;

const OPEN: Standing = { state: "open" };

const standingOf = ({ glance, seen }: Known, before: Standing | undefined): Standing => {
  // They passed once that is sure, and not as soon as all that are there have.
  const checked = glance.checked === "passing" ? seen?.checked : glance.checked;
  const last = checked === "passing" || checked === "failing" ? checked : before?.checked;
  return {
    state: endOf(glance.state),
    ...(last === undefined ? {} : { checked: last }),
    ...(glance.reviewed === null ? {} : { reviewed: glance.reviewed }),
    ...(glance.hasConflicts ? { hasConflicts: true } : {}),
  };
};

function newsOf({ seen }: Known, before: Standing, now: Standing): ReadonlyArray<Omit<News, "ref">> {
  if (now.state !== before.state) {
    const who = seen?.stateBy?.is === now.state ? seen.stateBy.who : undefined;
    return [{ what: now.state === "open" ? "reopened" : now.state, who }];
  }
  const { checked, reviewed, hasConflicts } = now;
  return now.state !== "open"
    ? []
    : [
        ...(checked === undefined || checked === before.checked ? [] : [{ what: checked }]),
        ...(hasConflicts === before.hasConflicts || hasConflicts === undefined ? [] : [{ what: "conflicts" as const }]),
        ...(reviewed === undefined || reviewed === "required" || reviewed === before.reviewed
          ? []
          : [{ what: reviewed, who: seen?.reviewedBy?.is === reviewed ? seen.reviewedBy.who : undefined }]),
      ];
}

/** Whether a thread gets this as an item, or is woken with it: `refreshing.ts`. */
const isToldAnyway = ({ isWatched, ref, seen }: Known, what: What): boolean =>
  isWatched ||
  // Of an issue that is closed in Loft, no thread is.
  (["merged", "closed", "reopened"].includes(what) && (ref.kind === "pull" || seen?.stateBy === undefined));

/** What a thread does not know yet of what it may hear of, each thing once, and what it knows then. */
export function sinceLast(
  rows: ReadonlyArray<Known>,
  {
    threadId,
    started,
    before,
  }: {
    readonly threadId: ThreadId;
    readonly started: ReadonlyArray<ThreadId>;
    readonly before: Standings | undefined;
  },
): { readonly known: Standings; readonly news: ReadonlyArray<News> } {
  const isOwn = (row: Known) => row.threadId === threadId;
  const byKey = new Map<string, Known>();
  for (const row of rows) {
    const key = itemKey(row.address, row.ref);
    const other = byKey.get(key);
    const isLater = (row.lookedAt ?? 0) > (other?.lookedAt ?? 0);
    if (other === undefined || (isOwn(row) ? !isOwn(other) : !isOwn(other) && isLater)) {
      byKey.set(key, row);
    }
  }
  const all = [...byKey].map(([key, row]) => {
    const last = before?.[key];
    const passive = isOwn(row) ? row.seen?.passive : undefined;
    const now = { ...standingOf(row, last), ...(passive === undefined ? {} : { passive }) };
    // Of what it has started, the end is news also where it comes with the first word. All else is known as it is found.
    const from = last ?? (row.endedAt !== null && started.includes(row.threadId) ? OPEN : now);
    const news = before === undefined ? [] : newsOf(row, from, now);
    const changes = news.filter(({ what, who }) => who !== threadId && !(isOwn(row) && isToldAnyway(row, what)));
    if (passive !== undefined) {
      for (const what of PassiveEvent.literals) {
        if (
          passive[what] !== undefined &&
          passive[what] !== last?.passive?.[what] &&
          !changes.some((one) => one.what === what)
        ) {
          changes.push({ what });
        }
      }
    }

    return {
      key,
      now,
      news: changes.map((one): News => Object.assign({ ref: row.ref }, one)),
    };
  });
  return {
    known: Object.fromEntries(all.map(({ key, now }) => [key, now])),
    news: all.flatMap(({ news }) => news),
  };
}

/** How many lines there are at most, and how many names in each. */
const MOST = 10;

/** In a few lines, by what happened and who did it. `nameOf` is `acme/app#12`, or `#12` if it `isShort`. */
export function newsText(news: ReadonlyArray<News>, nameOf: (ref: ItemRef, isShort?: boolean) => string): string {
  const byWords = Map.groupBy(
    news,
    ({ what, who }) =>
      `${WHAT[what]}${who === undefined ? "" : who === "person" ? " by the person" : ` by the agent of ${mentionHref({ kind: "thread", id: who })}`}`,
  );
  const order = Object.keys(WHAT);
  const lines = [...byWords]
    .toSorted(([, [one]], [, [other]]) => order.indexOf(one?.what ?? "") - order.indexOf(other?.what ?? ""))
    .slice(0, MOST)
    .map(([words, all]) => {
      const refs = all
        .map(({ ref }) => ref)
        .toSorted((one, other) => one.repository.localeCompare(other.repository) || one.number - other.number)
        .slice(0, MOST);
      const names = refs.map((ref, index) => nameOf(ref, refs[index - 1]?.repository === ref.repository));
      return { text: `- ${words}: ${names.join(", ")}`, count: refs.length };
    });
  const left = news.length - lines.reduce((sum, { count }) => sum + count, 0);
  const more = `- And ${left} more: \`pulls__list\` and \`issues__list\` have those changed last first.`;
  return [...lines.map(({ text }) => text), ...(left === 0 ? [] : [more])].join("\n");
}
