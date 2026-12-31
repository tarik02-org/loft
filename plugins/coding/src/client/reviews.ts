import { commentsOf } from "../contract/Forge.ts";
import type { Entry, Person, Pull } from "../contract/Forge.ts";

export type Discussion = Extract<Entry, { readonly _tag: "Discussion" }>;

/** `asked` has said nothing yet. */
export type Verdict = "approved" | "changesRequested" | "commented" | "asked";
interface Reviewer {
  readonly person: Person;
  readonly verdict: Verdict;
}

/** Who was asked for a review or gave one, with what they said last. A remark after a verdict does not take it back. */
export function reviewersOf({
  author,
  reviewers,
  entries,
}: Pick<Pull, "author" | "reviewers" | "entries">): ReadonlyArray<Reviewer> {
  const all = new Map<string, Reviewer>(reviewers.map((person) => [person.login, { person, verdict: "asked" }]));
  for (const entry of entries) {
    const person = entry._tag === "Reviewed" ? entry.comment.author : null;
    if (entry._tag !== "Reviewed" || person === null || person.login === author?.login) {
      continue;
    }
    const { verdict } = entry;
    const before = all.get(person.login)?.verdict;
    if (verdict === "commented") {
      if (!person.isBot && (before === undefined || before === "asked")) {
        all.set(person.login, { person, verdict });
      }
    } else {
      all.set(person.login, { person, verdict: verdict === "dismissed" ? "commented" : verdict });
    }
  }
  return [...all.values()];
}

export const isOfBot = (entry: Entry): boolean => commentsOf(entry).every(({ author }) => author?.isBot ?? false);
/** What nobody has to do anything about any more. */
export const isSettled = (entry: Entry): boolean =>
  entry._tag === "Discussion" ? entry.isResolved : entry._tag === "Reviewed" && entry.verdict === "dismissed";

/** Those that somebody still has to answer. What bots say is theirs. */
export const openThreadsOf = ({ entries }: Pick<Pull, "entries">): ReadonlyArray<Discussion> =>
  entries.filter((entry): entry is Discussion => entry._tag === "Discussion" && !entry.isResolved && !isOfBot(entry));
