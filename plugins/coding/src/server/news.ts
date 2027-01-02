import { ThreadId } from "@loft/domain/Thread";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Schema from "effect/Schema";

import type { Glance } from "../Link.ts";
import { commentsInWords } from "../Notice.ts";
import type { News } from "../Notice.ts";
import type { Unplaced, UnplacedIssue } from "../contract/Adapters.ts";
import { Checked, PullState, Reviewed, checkedOf, commentsOf, hasFailed, isOver } from "../contract/Forge.ts";
import type { Entry, Pull, Stack, StackPlace } from "../contract/Forge.ts";

/** The most characters of each comment that a thread is woken with. */
const LONGEST = 600;
const MOST_COMMENTS = 5;

/** The person, or the thread whose agent it was. */
export const Who = Schema.Union([Schema.Literal("person"), ThreadId]);
export type Who = typeof Who.Type;

/** Whether it is over and how, or else open: a draft is that too. */
export const endOf = (state: PullState): "open" | "merged" | "closed" => (state === "draft" ? "open" : state);

/** For so long after checks were to run again, their host may list neither those that had failed nor the new ones. */
const UNTIL_LISTED = 30_000;

export const PullEvent = Schema.Literals(["checks", "comments", "reviews", "conflicts", "merged", "closed"]);
export const IssueEvent = Schema.Literals(["comments", "status", "assignees", "closed"]);
export const WatchEvents = Schema.NonEmptyArray(Schema.Union([PullEvent, IssueEvent]));
export type WatchEvents = typeof WatchEvents.Type;

export const PassiveEvent = Schema.Literals([
  "passing",
  "failing",
  "comments",
  "reviews",
  "conflicts",
  "merged",
  "closed",
  "status",
  "assignees",
]);

/** What was known of something at the last look. */
export const Seen = Schema.Struct({
  state: PullState,
  /** When each passive change was last seen, even after a watch ends. */
  passive: Schema.optionalKey(Schema.Record(PassiveEvent, Schema.optionalKey(Schema.Int))),
  /** The last commit of a pull request, as checks are of one. */
  commit: Schema.NullOr(Schema.String),
  /** What its checks came to, as far as the thread was told. */
  checked: Schema.NullOr(Checked),
  /** All checks there are passed. More may still come, as some start only after others. */
  isPassing: Schema.Boolean,
  hasConflicts: Schema.Boolean,
  /** Whether a check runs, so that there will be news soon. */
  isRunning: Schema.optionalKey(Schema.Boolean),
  /** Checks waiting for a person are unfinished, but need no faster polling. */
  isWaiting: Schema.optionalKey(Schema.Literal(true)),
  /** The comments there were. */
  comments: Schema.Array(Schema.String),
  /** Of one in a stack: the branch it goes into, and the one that all of it does in the end. */
  stack: Schema.optionalKey(Schema.Struct({ base: Schema.String, into: Schema.String })),
  /** Its checks had passed before its host moved it, so that they pass again is no news. */
  hadPassed: Schema.optionalKey(Schema.Boolean),
  // Only issues have these.
  /** The name of the status, where there is one. */
  status: Schema.optionalKey(Schema.String),
  /** Whose issue it is. */
  assignees: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Who ended it or opened it again, if that was done in Loft. It holds for as long as the host says the same. */
  stateBy: Schema.optionalKey(Schema.Struct({ is: Schema.Literals(["open", "merged", "closed"]), who: Who })),
  /** The same of what a review came to. */
  reviewedBy: Schema.optionalKey(Schema.Struct({ is: Reviewed, who: Who })),
  /** When Loft had checks run again last, in milliseconds since the epoch. */
  ranAgainAt: Schema.optionalKey(Schema.Finite),
});
export type Seen = typeof Seen.Type;

export type Looked =
  | { readonly kind: "pull"; readonly item: Unplaced<Pull> }
  | { readonly kind: "issue"; readonly item: UnplacedIssue };

/** Whether the one below is merged, and its host has not moved this one onto the next branch yet: it may not fit until then. */
const isMoving = ({ number, base, stack }: Unplaced<Pull>): boolean => {
  const layers = stack?.layers ?? [];
  const below = layers[layers.findIndex((layer) => layer.number === number) - 1];
  return below?.state === "merged" && below.head === base;
};

export const glanceOf = (looked: Looked): Glance => {
  const { title, url, state } = looked.item;
  return looked.kind === "issue"
    ? {
        title,
        url,
        state: looked.item.state,
        ...(looked.item.status === undefined ? {} : { status: looked.item.status }),
        head: null,
        checked: null,
        reviewed: null,
        hasConflicts: false,
      }
    : {
        title,
        url,
        state,
        head: looked.item.head,
        checked: checkedOf(looked.item.checks),
        reviewed: looked.item.reviewed,
        hasConflicts: looked.item.merging === "conflicts" && !isMoving(looked.item),
        ...(looked.item.stack === undefined ? {} : { stack: placeOf(looked.item.stack) }),
      };
};

const placeOf = ({ id, position, size }: Stack): StackPlace => ({ id, position, size });

const idsOf = (entries: ReadonlyArray<Entry>) => entries.flatMap(commentsOf).map(({ id }) => id);

const saidIn = (entry: Entry) => {
  const place =
    entry._tag === "Discussion"
      ? {
          file: entry.path,
          ...(entry.place === undefined ? (entry.isOnFile ? {} : { line: entry.line }) : { place: entry.place }),
        }
      : {};
  const verdict = entry._tag === "Reviewed" ? { review: entry.verdict } : {};
  return commentsOf(entry).map(({ id, author, body }) => ({
    id,
    comment: {
      by: author?.login ?? "somebody",
      ...verdict,
      ...place,
      text: Excerpt.start(body, LONGEST),
    },
  }));
};

/** What became of an issue in its project: its status, and whose it is. */
const movesOf = (
  before: Seen,
  seen: Seen,
  active: (kind: "status" | "assignees") => boolean,
): ReadonlyArray<string> => {
  const isSameStatus = before.status === undefined || seen.status === undefined || before.status === seen.status;
  const isOfTheSame =
    before.assignees === undefined ||
    seen.assignees === undefined ||
    before.assignees.toSorted().join("\n") === seen.assignees.toSorted().join("\n");
  return [
    ...(isSameStatus || !active("status") ? [] : [`status changed from ${before.status} to ${seen.status}`]),
    ...(isOfTheSame || !active("assignees")
      ? []
      : [seen.assignees.length === 0 ? "assigned to nobody now" : `assigned to ${seen.assignees.join(", ")}`]),
  ];
};

/**
 * Compares something with the last look at it. `news` is there if a thread that watches it should hear of it. Without a
 * last look there is nothing to compare with, and so no news.
 */
export function look(
  before: Seen | undefined,
  looked: Looked,
  at: number,
  on: WatchEvents | null = null,
): { readonly seen: Seen; readonly glance: Glance; readonly news: News | undefined } {
  const { item } = looked;
  const found = glanceOf(looked);
  const commit = looked.kind === "pull" ? looked.item.commit : null;
  const isSame = before?.commit === commit;
  const isUnlisted =
    isSame && found.checked === "passing" && before.ranAgainAt !== undefined && at - before.ranAgainAt < UNTIL_LISTED;
  const glance = isUnlisted ? { ...found, checked: "pending" as const } : found;
  const stack = looked.kind === "pull" ? looked.item.stack : undefined;
  /** What was below it is merged, so its host has given it another branch to go into, and mostly other commits. */
  const isMoved =
    looked.kind === "pull" &&
    before?.stack !== undefined &&
    looked.item.base !== before.stack.base &&
    looked.item.base === before.stack.into;
  const isOthers = isMoved || (looked.kind === "pull" && isMoving(looked.item));
  const hadPassed =
    glance.checked !== "failing" &&
    (before?.hadPassed === true ? isSame || isOthers : before?.isPassing === true && !isSame && isOthers);
  const told = isSame ? before.checked : null;
  const isPassing = glance.checked === "passing";
  // Checks that ran again may come to the same, and that is news too.
  const checked =
    glance.checked === "failing" || (isPassing && (before === undefined || (isSame && before.isPassing)))
      ? glance.checked
      : isPassing
        ? told
        : null;
  const seen: Seen = {
    state: item.state,
    commit,
    checked,
    isPassing,
    // As it was moved, its host may not know yet. If it stays so, that is told at the next look.
    hasConflicts: glance.hasConflicts && !isMoved,
    ...(looked.kind === "pull" && stack !== undefined ? { stack: { base: looked.item.base, into: stack.base } } : {}),
    ...(hadPassed ? { hadPassed } : {}),
    comments: idsOf(item.entries),
    ...(looked.kind === "pull"
      ? {
          isRunning: isUnlisted || looked.item.checks.some(({ state }) => state === "pending"),
          ...(looked.item.checks.some(({ state }) => state === "waiting") ? { isWaiting: true as const } : {}),
        }
      : {
          ...(looked.item.status === undefined ? {} : { status: looked.item.status.name }),
          assignees: looked.item.assignees.map(({ login }) => login),
        }),
    ...(before?.stateBy?.is === endOf(item.state) ? { stateBy: before.stateBy } : {}),
    ...(before?.reviewedBy !== undefined && before.reviewedBy.is === glance.reviewed
      ? { reviewedBy: before.reviewedBy }
      : {}),
    ...(isUnlisted ? { ranAgainAt: before.ranAgainAt } : {}),
  };
  if (before === undefined) {
    return { seen, glance, news: undefined };
  }

  const passive = { ...before.passive };
  const active = (what: typeof PassiveEvent.Type) => {
    const kind = what === "passing" || what === "failing" ? "checks" : what;
    if (on === null || on.includes(kind)) {
      return true;
    }
    passive[what] = at;
    return false;
  };

  const known = new Set(before.comments);
  const said = item.entries
    .flatMap(saidIn)
    .filter(({ id, comment }) => !known.has(id) && active(comment.review === undefined ? "comments" : "reviews"));
  const finished =
    glance.checked === "failing" &&
    told === "failing" &&
    (before.isRunning === true || before.isWaiting === true) &&
    !seen.isRunning &&
    !seen.isWaiting;
  const tellChecks =
    !isOver(item.state) &&
    (finished || (checked !== told && checked !== null && !(isPassing && told === null && hadPassed))) &&
    active(isPassing ? "passing" : "failing");
  const state = endOf(item.state);

  const happened = [
    ...(item.state !== before.state && (state === "open" ? isOver(before.state) : active(state))
      ? [`${isOver(item.state) ? item.state : "reopened"}${seen.stateBy?.who === "person" ? " by the person" : ""}`]
      : []),
    ...movesOf(before, seen, active),
    ...(tellChecks ? [finished ? "checks finished with failures" : `checks ${checked}`] : []),
    ...(seen.hasConflicts && !before.hasConflicts && active("conflicts")
      ? ["conflicts with the branch it goes into"]
      : []),
    ...(said.length > 0 ? [commentsInWords(said.length)] : []),
  ];

  const next = Object.keys(passive).length === 0 ? seen : { ...seen, passive };
  if (happened.length === 0) {
    return { seen: next, glance, news: undefined };
  }
  const failed = looked.kind === "pull" && tellChecks && checked === "failing" ? looked.item.checks : [];
  return {
    seen: next,
    glance,
    news: {
      happened,
      title: item.title,
      state: item.state,
      ...(failed.length === 0
        ? {}
        : {
            failed: failed.filter(hasFailed).map(({ id, name }) => ({ check: id, name })),
          }),
      ...(said.length === 0 ? {} : { comments: said.slice(-MOST_COMMENTS).map(({ comment }) => comment) }),
    },
  };
}
