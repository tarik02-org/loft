import { parseMentionHref, renderMention, mentionsIn } from "@loft/domain/Mention";
import { Caller } from "@loft/plugin/server/Caller";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { AddedAndRemoved } from "../../contract/Adapters.ts";
import { ItemList } from "../../contract/Forge.ts";
import type { AccountId, ForgeProblem, ItemRef, RepositoryRef } from "../../contract/Forge.ts";
import { refused } from "../usable.ts";
import type { makeKit } from "./kit.ts";

/** How many labels are named where none is like the one that is wanted. */
const MOST_NAMED = 30;

const Changed = Schema.Struct({
  add: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
  remove: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
});
type Changed = typeof Changed.Type;
const People = Schema.optionalKey(Changed);

/** What can be changed of a pull request and of an issue. Who people are said by, the descriptions of the tools say. */
export const Changes = {
  title: Schema.optionalKey(Schema.NonEmptyString),
  body: Schema.optionalKey(Schema.String.annotate({ description: "Markdown, in place of all that is there" })),
  state: Schema.optionalKey(ItemList),
  labels: Schema.optionalKey(Changed),
  assignees: People,
};
export const Reviewers = { reviewers: People };
/** The same for one that is made. */
const Names = Schema.optionalKey(Schema.Array(Schema.NonEmptyString));
export const Given = { labels: Names, assignees: Names };
export const GivenReviewers = { reviewers: Names };
export const BY = "People go by handle, `me` or their link in Loft.";

/** Words of a name, however they are put together: `needs-e2e` and `Needs: E2E`. */
const wordsOf = (name: string) =>
  name
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
const isIn = (one: string, other: string) => one !== "" && other.includes(one);
const isLike = (one: string, other: string) => {
  const [these, those] = [wordsOf(one), wordsOf(other)];
  const [whole, that] = [these.join(""), those.join("")];
  return these.some((word) => those.includes(word)) || isIn(whole, that) || isIn(that, whole);
};

/** The name as the host writes it, or nothing if it has none like that. */
const spelled = (there: ReadonlyArray<string>, name: string): string | undefined =>
  there.find((one) => one === name) ?? there.find((one) => one.toLowerCase() === name.toLowerCase());

const missing = (name: string, there: ReadonlyArray<string>) => {
  const near = there.filter((one) => isLike(one, name));
  const named = near.length > 0 ? near : there.slice(0, MOST_NAMED);
  return refused(
    `There is no label "${name}" there${named.length === 0 ? "" : `. ${near.length > 0 ? "Near it" : "There"} are: ${named.join(", ")}`}`,
  );
};

/** Makes of what an agent wants to change what hosts understand. */
export const makeChanging = ({
  accounts,
  outgoing,
}: Pick<Effect.Success<ReturnType<typeof makeKit>>, "accounts" | "outgoing">) => {
  /** Where labels are made before they are given, a host would make a wrong word one, and nobody would hear of it. */
  const labels = Effect.fnUntraced(function* (
    { accountId, repository }: RepositoryRef,
    { add = [], remove = [] }: Changed,
  ) {
    if (add.length + remove.length === 0) {
      return { add, remove };
    }
    const { threadId } = yield* Caller;
    const known = yield* accounts.ask(
      accountId,
      (adapter, host) => adapter.labels?.({ ...host, repository }) ?? Effect.undefined,
      threadId,
    );
    if (known === undefined) {
      return { add: Arr.dedupe(add), remove };
    }
    const there = known.map(({ name }) => name);
    const given: Array<string> = [];
    for (const name of add) {
      given.push(spelled(there, name) ?? (yield* missing(name, there)));
    }
    return {
      add: Arr.dedupe(given),
      remove: remove.map((name) => spelled(there, name) ?? name),
    };
  });

  /** The handle of who is meant. */
  const handleOf = Effect.fnUntraced(function* (accountId: AccountId, given: string) {
    const name = given.trim();
    const account = (yield* accounts.list).find(({ id }) => id === accountId);
    if (name === "me" && account !== undefined) {
      return account.person.login;
    }
    const target = parseMentionHref(name);
    const link = target === undefined ? name : renderMention({ ...target, label: name });
    const [mention] = mentionsIn(link);
    if (mention === undefined) {
      return name.replace(/^@/, "");
    }
    const handle = /^@(?<handle>\S+)$/.exec(yield* outgoing(accountId, link))?.groups?.["handle"];
    return (
      handle ?? (yield* refused(`Loft does not know how ${mention.label} is called there. Name them by their handle.`))
    );
  });
  const people = Effect.fnUntraced(function* (accountId: AccountId, { add = [], remove = [] }: Changed) {
    const handles = (names: ReadonlyArray<string>) => Effect.forEach(names, (name) => handleOf(accountId, name));
    return { add: Arr.dedupe(yield* handles(add)), remove: yield* handles(remove) } satisfies AddedAndRemoved;
  });

  return {
    labels,
    people,
    /**
     * Gives something that was just made these, and answers with a sentence for each that it did not get: it is there in
     * any case. Hosts refuse all names for one that is wrong, so each is tried by itself then.
     */
    give: Effect.fnUntraced(function* <R>(
      wanted: Readonly<Partial<Record<"labels" | "reviewers" | "assignees", ReadonlyArray<string>>>>,
      give: (change: {
        readonly [What in "labels" | "reviewers" | "assignees"]?: { readonly add: ReadonlyArray<string> };
      }) => Effect.Effect<unknown, ForgeProblem, R>,
    ) {
      const attempt = (what: string, names: ReadonlyArray<string>): Effect.Effect<ReadonlyArray<string>, never, R> =>
        give({ [what]: { add: names } }).pipe(
          Effect.as([]),
          Effect.catchTag("ForgeProblem", ({ detail }) =>
            names.length === 1
              ? Effect.succeed([`${what}: ${names.join()}. ${detail}`])
              : Effect.map(
                  Effect.forEach(names, (name) => attempt(what, [name])),
                  (all) => all.flat(),
                ),
          ),
        );
      const all = Object.entries(wanted).filter(([, names]) => names.length > 0);
      return (yield* Effect.forEach(all, ([what, names]) => attempt(what, names))).flat();
    }),
    /** Without what is not to change. Fails if that is all. */
    changeOf: Effect.fnUntraced(function* (
      ref: ItemRef,
      {
        title,
        body,
        state,
        labels: labelled,
        assignees,
        reviewers,
        ...rest
      }: {
        readonly title?: string;
        readonly body?: string;
        readonly state?: ItemList;
        readonly labels?: Changed;
        readonly assignees?: Changed;
        readonly reviewers?: Changed;
        readonly base?: string;
        readonly isDraft?: boolean;
        readonly isStacked?: boolean;
      },
      /** Puts the pictures into what is written. */
      shown: (text: string) => string = (text) => text,
    ) {
      const change = {
        ...rest,
        ...(title === undefined ? {} : { title }),
        ...(body === undefined ? {} : { body: shown(yield* outgoing(ref.accountId, body)) }),
        ...(state === undefined ? {} : { state }),
        ...(labelled === undefined ? {} : { labels: yield* labels(ref, labelled) }),
        ...(assignees === undefined ? {} : { assignees: yield* people(ref.accountId, assignees) }),
        ...(reviewers === undefined ? {} : { reviewers: yield* people(ref.accountId, reviewers) }),
      };
      return Object.keys(change).length === 0 ? yield* refused("Say what to change") : change;
    }),
  };
};
