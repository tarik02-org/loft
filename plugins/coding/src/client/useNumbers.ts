import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";

import { itemKey, shortNameOf } from "../contract/Forge.ts";
import type { Account, AccountId, ItemRef, RepositoryRef } from "../contract/Forge.ts";
import { useOverview } from "./codingContext.ts";
import { useFound, useMine, useMyIssues, useNumbered, useOpenItems, useRepositories } from "./codingQueries.ts";
import {
  MOST,
  distinct,
  offeredAtOnce,
  offeredLater,
  placesLeft,
  placesToAsk,
  searchesFor,
  typedOf,
} from "./numbers.ts";
import type { OfferedItem } from "./numbers.ts";

/** Hosts are searched from this many letters on. */
const LEAST_LETTERS = 2;
/** So many rows are kept for what hosts find by words, or have in their lists. */
const MOST_LATER = 5;

interface Wanted {
  /** What was typed behind the sign, and right before it. */
  readonly query: string;
  readonly before?: string | undefined;
  readonly projectId?: ProjectId | undefined;
  readonly threadId?: ThreadId | undefined;
  /** Whether threads there may use an account. */
  readonly isUsable: (account: Account) => boolean;
  /** Whether nobody has typed for a moment. Before, no host is asked for what is typed. */
  readonly isSettled: boolean;
}

interface Answer {
  readonly accountId: AccountId;
  readonly isPending: boolean;
  readonly error: Error | null;
}

/**
 * What `#` offers for what is typed: at once what is known, and apart from that what hosts say. They are asked for the
 * open ones of the project's repositories, for a number only where it is not known, and are searched only for words that
 * too few of all these have.
 */
export function useNumbers({ query, before, projectId, threadId, isUsable, isSettled }: Wanted) {
  const { accounts, links, forgeOf } = useOverview();
  const usable = new Map(accounts.filter(isUsable).map((account) => [account.id, account]));
  const forgeAt = ({ accountId }: Pick<RepositoryRef, "accountId">) => forgeOf(usable.get(accountId)?.kind);
  const keyOf = (ref: ItemRef) => itemKey(usable.get(ref.accountId)?.address, ref);
  const placeKey = ({ accountId, repository }: RepositoryRef) =>
    `${usable.get(accountId)?.address} ${repository.toLowerCase()}`;
  const offered = (items: ReadonlyArray<Omit<OfferedItem, "name">>): ReadonlyArray<OfferedItem> =>
    items.flatMap((item) =>
      usable.has(item.ref.accountId) ? [{ ...item, name: shortNameOf(item.ref, forgeAt(item.ref)) }] : [],
    );
  const hasCode = (ref: Pick<RepositoryRef, "accountId">) => forgeAt(ref)?.can.includes("code") === true;
  const placesOf = (items: ReadonlyArray<Pick<OfferedItem, "ref">>) =>
    items
      .map(({ ref: { accountId, repository } }): RepositoryRef => ({ accountId, repository }))
      .filter((ref) => hasCode(ref));

  const typed = typedOf(query);

  const repositories = useRepositories(projectId, true);
  const ofProject = (repositories.data ?? [])
    .flatMap(({ accountId, repository }): ReadonlyArray<RepositoryRef> =>
      accountId === null ? [] : [{ accountId, repository }],
    )
    .filter(hasCode);
  const linkedItems = offered(
    links.flatMap(({ threadId: of, ref, glance }) =>
      threadId !== undefined && of === threadId && glance !== null ? [{ ...glance, ref, updatedAt: 0 }] : [],
    ),
  );
  const ofThread = placesOf(links.filter((link) => threadId !== undefined && link.threadId === threadId));
  const [pulls, issues] = [useMine().data?.accounts ?? [], useMyIssues().data?.accounts ?? []];
  const mine = offered([...pulls.flatMap(({ items }) => items), ...issues.flatMap(({ items }) => items)]).toSorted(
    (one, other) => other.updatedAt - one.updatedAt,
  );
  const otherLinks = offered(
    links.flatMap(({ ref, glance }) => (glance === null ? [] : [{ ...glance, ref, updatedAt: 0 }])),
  );

  const places = placesToAsk({
    typed,
    before,
    ofProject,
    ofThread,
    lately: placesOf([...mine, ...otherLinks]),
    hosts: distinct(
      [...usable.values()].filter(({ id }) => hasCode({ accountId: id })),
      ({ address }) => address,
    ).map(({ id }) => id),
    keyOf: placeKey,
  });
  const listedPlaces =
    before === undefined
      ? places.filter((place) => ofProject.some((one) => placeKey(one) === placeKey(place)))
      : typed._tag === "Number"
        ? []
        : places;
  const lists = useOpenItems(
    listedPlaces.map((of) => ({ of, hasIssues: forgeAt(of)?.can.includes("issues") === true })),
  );

  const near = [ofProject, ofThread].map((all) => new Set(all.map(placeKey)));
  const nearestOf = (isIt: (places: ReadonlySet<string>) => boolean) => {
    const at = near.findIndex(isIt);
    return at === -1 ? near.length : at;
  };
  const atOnce = offeredAtOnce({
    typed,
    before,
    linked: linkedItems,
    // Which are near is known only then, and nothing is to move.
    known: repositories.isLoading ? [] : [...offered(lists.atHand), ...mine, ...otherLinks],
    distanceOf: (ref) => nearestOf((all) => all.has(placeKey(ref))),
    nearest: nearestOf(({ size }) => size > 0),
    keyOf,
  });
  const shown = [...atOnce.linked, ...atOnce.others];
  const listed = offered(lists.later.flatMap(({ items }): ReadonlyArray<Omit<OfferedItem, "name">> => items));
  const inLists = offeredLater({ typed, before, keyOf }, listed, [], shown);

  const areListsHere = !repositories.isLoading && lists.later.every(({ isPending }) => !isPending);
  const left = typed._tag === "Number" ? placesLeft(places, shown, forgeAt, placeKey) : [];
  const unknown = typed._tag === "Number" ? left.map(({ place }) => ({ ...place, number: typed.number })) : [];
  const words = typed._tag === "Words" && typed.words.length >= LEAST_LETTERS ? typed.words : undefined;
  const isSearched = words !== undefined && !(areListsHere && shown.length + inLists.length >= MOST);
  const searches =
    isSearched && isSettled && areListsHere
      ? searchesFor({ words, before, accounts: [...usable.values()], forgeOf, places })
      : [];
  const numbered = useNumbered(isSettled ? unknown : []);
  const found = useFound(searches);
  const answers: ReadonlyArray<Answer> = [
    ...lists.later,
    ...numbered.flatMap(({ isPending, error }, at) => {
      const accountId = unknown[at]?.accountId;
      return accountId === undefined ? [] : [{ accountId, isPending, error }];
    }),
    ...found.flatMap(({ isPending, error }, at) => {
      const accountId = searches[at]?.accountId;
      return accountId === undefined ? [] : [{ accountId, isPending, error }];
    }),
  ];

  const rowsLater =
    typed._tag === "Number"
      ? left.reduce((sum, { rows }) => sum + rows, 0)
      : typed._tag !== "Other" &&
          (isSearched || !areListsHere || inLists.length > 0 || lists.later.some(({ error }) => error !== null))
        ? MOST_LATER
        : 0;
  const isAlone = ofProject.length === 1 ? ofProject[0] : undefined;
  return {
    ...atOnce,
    later: {
      /** Whom it may come from. */
      hosts: [
        ...new Set(
          [...usable.values()].flatMap(({ id, kind }) => {
            const forge = forgeOf(kind);
            const isAsked =
              places.some(({ accountId }) => accountId === id) ||
              (words !== undefined && before === undefined && forge?.issuesIn === "project");
            return forge !== undefined && isAsked ? [forge.name] : [];
          }),
        ),
      ],
      rowsLater,
      items: offeredLater(
        { typed, before, keyOf },
        listed,
        offered([...numbered.flatMap(({ data = [] }) => data), ...found.flatMap(({ data }) => data?.items ?? [])]),
        shown,
      ).slice(0, rowsLater),
      isComplete: isSettled && areListsHere && answers.every(({ isPending }) => !isPending),
      notes: [...Map.groupBy(answers, ({ accountId }) => accountId)].flatMap(([id, all]) => {
        const problem = all.find(({ error }) => error !== null)?.error?.message;
        const name = forgeAt({ accountId: id })?.name ?? "";
        return problem !== undefined
          ? [{ id, name, problem }]
          : all.some(({ isPending }) => isPending)
            ? [{ id, name }]
            : [];
      }),
    },
    /** Where it is, unless there is only one place that it could be. */
    placeOf: (ref: ItemRef): string | undefined =>
      (ref.kind === "issue" && forgeAt(ref)?.issuesIn === "project") ||
      (isAlone !== undefined && placeKey(isAlone) === placeKey(ref))
        ? undefined
        : ref.repository,
  };
}
