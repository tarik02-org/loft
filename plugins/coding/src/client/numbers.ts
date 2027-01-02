import * as SearchWords from "@loft/utils/SearchWords";

import { isFor, isOver, isSameRepository } from "../contract/Forge.ts";
import type { Account, AccountId, ForgeKind, ItemRef, RepositoryRef, ShownForge } from "../contract/Forge.ts";
import type { FoundItem, HostSearch } from "../contract/finding.ts";

// What `#` means as somebody types, what of it is known already, and where else it is looked for.

export type Typed =
  | { readonly _tag: "Nothing" }
  | { readonly _tag: "Number"; readonly number: number }
  | { readonly _tag: "Words"; readonly words: string }
  /** Something else that begins so, such as a color. */
  | { readonly _tag: "Other" };

const NUMBER = /^[1-9]\d{0,8}$/;
/** `#fff` or `#a1b2c3`. Of digits alone it is a number. */
const COLOR = /^(?:[\da-f]{3}|[\da-f]{6})$/i;

export function typedOf(query: string): Typed {
  if (query === "") {
    return { _tag: "Nothing" };
  }
  if (NUMBER.test(query)) {
    return { _tag: "Number", number: Number(query) };
  }
  return COLOR.test(query) || !/\p{L}/u.test(query) ? { _tag: "Other" } : { _tag: "Words", words: query };
}

/** A repository that may stand right before the sign: `acme/app#12`. */
export const REPOSITORY_BEFORE = /^[\w.-]+(?:\/[\w.-]+)+$/;

export interface OfferedItem extends Pick<FoundItem, "ref" | "title" | "state" | "status" | "updatedAt"> {
  /** `#12`, `!12` or `ABC-12`. */
  readonly name: string;
}

/** So many of one kind are offered. */
export const MOST = 8;
const MOST_LINKED = 5;
/** The most repositories that are asked for one thing. */
const MOST_ASKED = 5;
/** Where nothing says which are meant, those that the person had to do with last. */
const MOST_LATELY = 3;

const isMeant =
  (typed: Typed, before: string | undefined) =>
  ({ ref, name, title }: OfferedItem): boolean => {
    if (before !== undefined && !isSameRepository(ref.repository, before)) {
      return false;
    }
    switch (typed._tag) {
      case "Nothing":
        return true;
      case "Number":
        // The key of a project is a part of the name, so `ABC-12` is not `#12`.
        return ref.number === typed.number && /^\D\d+$/.test(name);
      case "Words":
        return SearchWords.areIn(`${name} ${title}`, SearchWords.of(typed.words));
      case "Other":
        return false;
    }
  };

/** Each once, as the first has it. */
export function distinct<One>(all: ReadonlyArray<One>, keyOf: (one: One) => string): ReadonlyArray<One> {
  const byKey = new Map<string, One>();
  for (const one of all) {
    const key = keyOf(one);
    if (!byKey.has(key)) {
      byKey.set(key, one);
    }
  }
  return [...byKey.values()];
}

interface KnownItems {
  readonly typed: Typed;
  readonly before: string | undefined;
  /** What the thread is about. */
  readonly linked: ReadonlyArray<OfferedItem>;
  /** All else that is known without asking anybody. */
  readonly known: ReadonlyArray<OfferedItem>;
  /** 0 for what is in a repository of the project, 1 in one that the thread is about, and 2 for all others. */
  readonly distanceOf: (ref: ItemRef) => number;
  /** How far the nearest repositories are that there are, whatever is known of them. */
  readonly nearest: number;
  readonly keyOf: (ref: ItemRef) => string;
}

/** What is offered at once: what the thread is about, and the others, the nearest first. */
export function offeredAtOnce({ typed, before, linked, known, distanceOf, nearest, keyOf }: KnownItems) {
  const isIt = isMeant(typed, before);
  const keyOfItem = ({ ref }: OfferedItem) => keyOf(ref);
  const first = distinct(linked.filter(isIt), keyOfItem).slice(0, MOST_LINKED);
  const taken = new Set(first.map(keyOfItem));
  const others = distinct(known.filter(isIt), keyOfItem).filter((item) => !taken.has(keyOfItem(item)));
  const words = typed._tag === "Words" ? typed.words : "";
  const rankOf = ({ name, title }: OfferedItem) => SearchWords.rankOf(`${name} ${title}`, words);
  return {
    linked: first,
    others: others
      // Before anything is typed, what is over or far away is only in the way.
      .filter(({ ref, state }) => typed._tag !== "Nothing" || (distanceOf(ref) === nearest && !isOver(state)))
      .toSorted(
        (one, other) =>
          distanceOf(one.ref) - distanceOf(other.ref) || rankOf(one) - rankOf(other) || other.updatedAt - one.updatedAt,
      )
      .slice(0, MOST),
  };
}

interface KnownPlaces {
  readonly typed: Typed;
  readonly before: string | undefined;
  /** The repositories of the project, those that the thread is about, and those of all else that is known. */
  readonly ofProject: ReadonlyArray<RepositoryRef>;
  readonly ofThread: ReadonlyArray<RepositoryRef>;
  readonly lately: ReadonlyArray<RepositoryRef>;
  /** All accounts on code hosts, for a repository of which nobody knows which one sees it. */
  readonly hosts: ReadonlyArray<AccountId>;
  readonly keyOf: (ref: RepositoryRef) => string;
}

/** Where it is looked for beside that. */
export function placesToAsk({
  typed,
  before,
  ofProject,
  ofThread,
  lately,
  hosts,
  keyOf,
}: KnownPlaces): ReadonlyArray<RepositoryRef> {
  const near = distinct([...ofProject, ...ofThread], keyOf);
  const all = distinct([...near, ...lately], keyOf);
  if (before === undefined) {
    return near.length > 0 ? near.slice(0, MOST_ASKED) : all.slice(0, MOST_LATELY);
  }
  const named = all.filter(({ repository }) => isSameRepository(repository, before));
  return named.length > 0 || typed._tag !== "Number"
    ? named
    : hosts.slice(0, MOST_ASKED).map((accountId) => ({ accountId, repository: before }));
}

/** The places where a number may have more than is offered already, and how many rows each may still bring. */
export const placesLeft = (
  places: ReadonlyArray<RepositoryRef>,
  shown: ReadonlyArray<OfferedItem>,
  forgeAt: (place: RepositoryRef) => ShownForge | undefined,
  keyOf: (ref: RepositoryRef) => string,
) =>
  places.flatMap((place) => {
    // Where pull requests have a sign of their own, an issue may have the same number.
    const most = forgeAt(place)?.pull?.sign === "#" ? 1 : 2;
    const rows = most - shown.filter(({ ref }) => keyOf(ref) === keyOf(place)).length;
    return rows > 0 ? [{ place, rows }] : [];
  });

/** What a host has said, and when. */
export interface Answered {
  readonly at: number;
  readonly items: ReadonlyArray<OfferedItem>;
}

/** What hosts have said, without what is offered already. Whoever answers later comes below, so that nothing moves. */
export const offeredLater = (
  { typed, before, keyOf }: Pick<KnownItems, "typed" | "before" | "keyOf">,
  /** Of lists that were on the way. */
  listed: ReadonlyArray<Answered>,
  /** By the number or the words themselves. */
  found: ReadonlyArray<Answered>,
  atOnce: ReadonlyArray<OfferedItem>,
): ReadonlyArray<OfferedItem> => {
  const taken = new Set(atOnce.map(({ ref }) => keyOf(ref)));
  const meant = listed.map(({ at, items }) => ({
    at,
    items: items.filter(isMeant(typed, before)).toSorted((one, other) => other.updatedAt - one.updatedAt),
  }));
  const all = [...meant, ...found].toSorted((one, other) => one.at - other.at).flatMap(({ items }) => items);
  return distinct(all, ({ ref }) => keyOf(ref)).filter(({ ref }) => !taken.has(keyOf(ref)));
};

interface SearchesOptions {
  readonly words: string;
  readonly before: string | undefined;
  readonly accounts: ReadonlyArray<Account>;
  readonly forgeOf: (kind: ForgeKind) => ShownForge | undefined;
  readonly places: ReadonlyArray<RepositoryRef>;
}

/** What each account is asked for words: pull requests and issues of these repositories, and all issues of a tracker. */
export const searchesFor = ({ words, before, accounts, forgeOf, places }: SearchesOptions) =>
  accounts.flatMap((account): ReadonlyArray<{ readonly accountId: AccountId } & HostSearch> => {
    const forge = forgeOf(account.kind);
    if (forge?.can.includes("searches") !== true) {
      return [];
    }

    const search = (kind: ItemRef["kind"], repositories: ReadonlyArray<string>) => ({
      accountId: account.id,
      kind,
      text: words,
      inTitle: true,
      repositories,
      by: {},
    });
    const there = places.filter(({ accountId }) => accountId === account.id).map(({ repository }) => repository);
    // The issues of a tracker are in no repository.
    const isTracker = forge.issuesIn === "project" && isFor(account, forge) && before === undefined;
    return [
      ...(there.length === 0 ? [] : [search("pull", there)]),
      ...(isTracker
        ? [search("issue", [])]
        : there.length > 0 && forge.can.includes("issues")
          ? [search("issue", there)]
          : []),
    ];
  });
