import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { asking } from "@loft/plugin/client/ask";
import { useBringThreads, useThreads } from "@loft/plugin/client/known";
import { useWanted } from "@loft/plugin/client/wanted";
import { useQuery } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import { useEffect, useEffectEvent } from "react";

import type { Link } from "../Link.ts";
import type { Speaking, SpokenItem } from "../Spoken.ts";
import { isAboutAccess, isForgeProblem, isSameRepository, itemKey } from "../contract/Forge.ts";
import type { AccountId, CommitRef, ItemRef, RepositoryRef } from "../contract/Forge.ts";
import { mentionOf } from "../mention.ts";
import { commitAt, itemAt } from "../pages.ts";
import { TOPICS } from "../topics.ts";
import { ALL, told, useCoding, useOverview } from "./codingContext.ts";

const NOTHING_SPOKEN: ReadonlyArray<SpokenItem> = [];
const NO_SPEAKERS: ReadonlyArray<Speaking> = [];

/** Says that a person opened a thread, or came back to the page with it: what it is about is then looked at more often. */
export function useOpened(threadId: ThreadId) {
  const { client } = useCoding();
  useQuery({
    queryKey: [ALL, "opened", threadId],
    queryFn: asking(() => Effect.as(client.opened({ threadId }), null)),
  });
}

/** What threads of a project have spoken of. */
export function useSpoken(projectId: ProjectId): ReadonlyArray<SpokenItem> {
  const { client } = useCoding();
  const { data = NOTHING_SPOKEN } = useQuery({
    queryKey: [ALL, TOPICS.spoken, projectId],
    queryFn: asking(() => client.spoken({ projectId })),
    ...told,
  });
  return data;
}

/** The threads that have spoken of something. */
export function useSpeakers(of: ItemRef): ReadonlyArray<Speaking> {
  const { client } = useCoding();
  const { data = NO_SPEAKERS } = useQuery({
    queryKey: [ALL, TOPICS.spoken, "of", of],
    queryFn: asking(() => client.speakers(of)),
    ...told,
  });
  return data;
}

/** Of which kind the host is that something is on. */
export function useForgeOf({ accountId }: Pick<RepositoryRef, "accountId">) {
  const { accounts, forgeOf } = useOverview();
  const account = accounts.find(({ id }) => id === accountId);
  return { account, forge: forgeOf(account?.kind) };
}

export function useForgeAt(address: string) {
  const { accounts, forgeOf } = useOverview();
  return forgeOf(accounts.find((account) => account.address === address)?.kind);
}

/** The links to the same thing, whichever accounts they have. */
export function useLinksTo(ref: ItemRef): ReadonlyArray<Link> {
  const { accounts, links } = useOverview();
  const hostOf = ({ accountId }: ItemRef) => accounts.find(({ id }) => id === accountId)?.address;
  const key = itemKey(hostOf(ref), ref);
  return links.filter((link) => itemKey(hostOf(link.ref), link.ref) === key);
}

/**
 * What a page is of, as far as that is known without asking a host. Which of several accounts sees it may turn out only
 * when it is opened: `useAccountThatSees`.
 */
export function useItemAt(page: string) {
  const { accounts, forgeOf, accountOn } = useOverview();
  const item = itemAt(page, accounts, (kind) => forgeOf(kind)?.pages);
  if (item === undefined) {
    return undefined;
  }

  const { address, repository, kind, number, isOfChanges } = item;
  const account = accountOn(
    address,
    (ref) => isSameRepository(ref.repository, repository) && ref.kind === kind && ref.number === number,
  );
  return account === undefined
    ? undefined
    : {
        ref: { accountId: account.id, repository, kind, number } satisfies ItemRef,
        forge: forgeOf(account.kind),
        isOfChanges,
      };
}

/** The same for the page of a commit. */
export function useCommitAt(page: string): CommitRef | undefined {
  const { accounts, forgeOf, accountOn } = useOverview();
  const found = commitAt(page, accounts, (kind) => forgeOf(kind)?.commits);
  if (found === undefined) {
    return undefined;
  }

  const { address, repository, commit, pull } = found;
  // An account that something in the repository is linked with sees that.
  const account = accountOn(address, (ref) => isSameRepository(ref.repository, repository));
  return account === undefined
    ? undefined
    : { accountId: account.id, repository, commit, ...(pull === undefined ? {} : { pull }) };
}

/** Where a host refuses something to an account and has others: the one that sees it. */
function useAccountThatSees({ accountId, repository }: RepositoryRef, error: Error | null): AccountId | undefined {
  const { client } = useCoding();
  const { accounts } = useOverview();
  const address = accounts.find(({ id }) => id === accountId)?.address;
  const isRefused = isForgeProblem(error) && isAboutAccess(error);
  const { data } = useQuery({
    queryKey: [ALL, "accountFor", accountId, repository],
    queryFn: asking(() => client.accountFor({ accountId, repository })),
    enabled: isRefused && accounts.filter((account) => account.address === address).length > 1,
  });
  // An answer to an earlier refusal may still be there.
  return !isRefused || data === accountId ? undefined : (data ?? undefined);
}

/** Tells of the account that sees something, once the one that it was asked with does not. */
export function useOtherAccount(ref: RepositoryRef, error: Error | null, onOther: (id: AccountId) => void): void {
  const other = useAccountThatSees(ref, error);
  const tell = useEffectEvent(onOther);
  useEffect(() => {
    if (other !== undefined) {
      tell(other);
    }
  }, [other]);
}

/** Has the tab of a pull request show its changes, also if it is opened only now. */
export function useWantedChanges(ref: ItemRef) {
  const { wantedChanges } = useCoding();
  const { id } = mentionOf(ref);
  return {
    areWanted: useWanted(wantedChanges, id) !== undefined,
    want: () => {
      wantedChanges.want(id, {});
    },
    done: () => {
      wantedChanges.done(id);
    },
  };
}

/** Those of them that threads of a project have, or any thread where nobody says which. */
export function useLinksIn(projectId: ProjectId | undefined, ref: ItemRef): ReadonlyArray<Link> {
  const links = useLinksTo(ref);
  useBringThreads(links.map(({ threadId }) => threadId));
  const threads = useThreads();
  const here = new Set(
    threads.filter((thread) => projectId === undefined || thread.projectId === projectId).map(({ id }) => id),
  );
  return links.filter(({ threadId }) => here.has(threadId));
}

/** For a list of things in a project: what each is on, and as what a thread knows it that is about it already. */
export function useProjectItems(projectId: ProjectId) {
  const { accounts, links, forgeOf } = useOverview();
  const threads = useThreads();
  const accountOf = new Map(accounts.map((account) => [account.id, account]));
  const keyOf = (ref: ItemRef) => itemKey(accountOf.get(ref.accountId)?.address, ref);
  const here = new Set(threads.filter((thread) => thread.projectId === projectId).map(({ id }) => id));
  const linked = Map.groupBy(
    links.filter(({ threadId }) => here.has(threadId)),
    ({ ref }) => keyOf(ref),
  );

  return {
    forgeOf: ({ accountId }: ItemRef) => forgeOf(accountOf.get(accountId)?.kind),
    linkedAs: (ref: ItemRef): ItemRef => linked.get(keyOf(ref))?.[0]?.ref ?? ref,
  };
}
