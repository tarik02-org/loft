import type { CredentialRef } from "@loft/domain/Credential";
import { PluginId } from "@loft/domain/Plugin";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { clientOf, followed } from "@loft/plugin/client/OtherHalf";
import { asking } from "@loft/plugin/client/ask";
import { useChanging, usePluginChange } from "@loft/plugin/client/change";
import { useLook, useStatuses } from "@loft/plugin/client/connectionStatus";
import { useBringThreads, useThreads } from "@loft/plugin/client/known";
import { makePluginContext } from "@loft/plugin/client/shared";
import { makeWanted, useWanted } from "@loft/plugin/client/wanted";
import { keepPreviousData, queryOptions, skipToken, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import { useEffect, useEffectEvent, useState } from "react";
import { createStore, useStore } from "zustand";

import { CodingRpcs } from "../CodingRpcs.ts";
import type { SignedIn } from "../CodingRpcs.ts";
import type { Link } from "../Link.ts";
import type { Speaking, SpokenItem } from "../Spoken.ts";
import {
  ForgeProblem,
  hasFailed,
  isAboutAccess,
  isForgeProblem,
  isSameRepository,
  itemKey,
} from "../contract/Forge.ts";
import type {
  Access,
  AccountId,
  Check,
  Comment,
  CommitRef,
  Feeling,
  FileRef,
  ForgeKind,
  HeadBranch,
  Issue,
  IssueSearch,
  ItemList,
  ItemRef,
  Pull,
  Reaction,
  Reactors,
  RepositoryRef,
  Seen,
  SeenFile,
  ShownForge,
  WholeFile,
} from "../contract/Forge.ts";
import type { HostSearch } from "../contract/finding.ts";
import { rightsOf } from "../contract/rights.ts";
import type { Rights } from "../contract/rights.ts";
import { mentionOf } from "../mention.ts";
import { commitAt, itemAt } from "../pages.ts";
import { TOPICS } from "../topics.ts";

/** How each account does. */
export function useAccountStatuses() {
  const { client } = useCoding();
  return useStatuses(ALL, () => client.statuses());
}
export function useLookAt(id: AccountId) {
  const { client } = useCoding();
  useLook(ALL, id, () => client.look({ id }));
}

export function usePullUpdates(id: AccountId) {
  const { client } = useCoding();
  const queryKey = [ALL, TOPICS.statuses, "pullUpdates", id];
  const { data } = useQuery({ queryKey, queryFn: asking(() => client.pullUpdates({ id })), ...told });
  const retry = usePluginChange(queryKey, () => client.retryEvents({ id }));
  return { updates: data, retry };
}

/** How long somebody has paused before a host is asked for what they write. */
export const SEARCH_PAUSE_MILLISECONDS = 250;

/** All that is kept, to be read again after a change. What follows one of `TOPICS` has its name behind it. */
const ALL = "coding";
/** Apart from that, or each change would have hosts searched again. */
const FOUND = "coding/found";
/** Files as they are with a commit, which no change makes others. */
const WHOLE = "coding/whole";
/** The page of the settings that has its accounts. */
export const SETTINGS = PluginId.make(ALL);
const told = { staleTime: Infinity } as const;

const NO_HOSTS: ReadonlyArray<ShownForge> = [];
const NOBODY: SignedIn = { accounts: [], sites: [] };
const NO_LINKS: ReadonlyArray<Link> = [];
const NOTHING_SPOKEN: ReadonlyArray<SpokenItem> = [];
const NO_SPEAKERS: ReadonlyArray<Speaking> = [];

/** Asks the server, and follows which kinds of hosts there are, for as long as the app is open. */
export const makeCoding = Effect.gen(function* () {
  const client = yield* clientOf(CodingRpcs);
  const hosts = createStore(() => NO_HOSTS);
  yield* followed(client.hosts(), (next) => {
    hosts.setState(next, true);
  });
  return {
    client,
    /** Pull requests whose changes somebody has pressed a link to, by their IDs. */
    wantedChanges: makeWanted<string, object>(),
    /** The line of a file that somebody is to be led to, by the file. */
    wantedLines: makeWanted<string, { readonly line: number }>(),
    hosts,
  };
});

/** What the plugin knows here, for whatever draws it. */
export class Client extends Context.Service<Client, Effect.Success<typeof makeCoding>>()("coding/Client") {}
export type Coding = Effect.Success<typeof makeCoding>;

export const { within, useShared: useCoding } = makePluginContext<Coding>();

/** Kinds of hosts, whom Loft is there, and what threads are about. */
export function useOverview() {
  const { client, hosts } = useCoding();
  const forges = useStore(hosts);
  const { data: signedIn = NOBODY, isPending } = useQuery({
    queryKey: [ALL, TOPICS.accounts],
    queryFn: asking(() => client.accounts()),
    ...told,
  });
  const { data: links = NO_LINKS } = useQuery({
    queryKey: [ALL, TOPICS.links],
    queryFn: asking(() => client.links()),
    ...told,
  });
  const { accounts } = signedIn;
  return {
    forges,
    links,
    ...signedIn,
    /** Whether the accounts are not known yet. */
    isPending,
    forgeOf: (kind: ForgeKind | undefined) => forges.find((forge) => forge.kind === kind),
    /** The account that something there is linked with, or one that works. */
    accountOn: (address: string, isIt: (ref: ItemRef) => boolean) => {
      const there = accounts.filter((account) => account.address === address);
      const linked = links.find(({ ref }) => isIt(ref) && there.some(({ id }) => id === ref.accountId));
      return (
        there.find(({ id }) => id === linked?.ref.accountId) ??
        there.find(({ problem }) => problem === null) ??
        there[0]
      );
    },
  };
}

function makeSteadyLinks() {
  let last: ReadonlyArray<Link> = NO_LINKS;
  return (next: ReadonlyArray<Link>): ReadonlyArray<Link> => {
    if (!Equal.equals(last, next)) {
      last = next;
    }
    return last;
  };
}

/** Links belonging to a single thread, stable across updates to other threads' links. */
export function useLinksOfThread(threadId: ThreadId): ReadonlyArray<Link> {
  const { client } = useCoding();
  const [steady] = useState(makeSteadyLinks);
  const { data = NO_LINKS } = useQuery({
    queryKey: [ALL, TOPICS.links],
    queryFn: asking(() => client.links()),
    select: (all) => steady(all.filter((link) => link.threadId === threadId)),
    ...told,
  });
  return data;
}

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

const SECOND = 1000;
/** How often to look again while checks run, and otherwise. */
const SOON = 15 * SECOND;
const LATER = 60 * SECOND;
/** How long settings are taken for what they were. */
const SETTLED = 60 * LATER;

export function usePull(ref: ItemRef, shown: boolean) {
  const { client } = useCoding();
  return useQuery({
    queryKey: [ALL, "pull", ref],
    queryFn: asking(() => client.pull(ref)),
    enabled: shown,
    refetchInterval: ({ state: { data } }) =>
      data?.checks.some(({ state }) => state === "pending") === true ? SOON : LATER,
  });
}
export function useFiles(ref: ItemRef, commit: string, shown: boolean) {
  const { client } = useCoding();
  return useQuery({
    // Another commit changes other files.
    queryKey: [ALL, "files", ref, commit],
    queryFn: asking(() => client.files(ref)),
    enabled: shown,
    staleTime: Infinity,
  });
}
/** It never changes, so it is asked for once, whether a link says its pull request or not. */
export function useCommit({ accountId, repository, commit }: CommitRef, shown: boolean) {
  const { client } = useCoding();
  return useQuery({
    queryKey: [ALL, "commit", accountId, repository, commit],
    queryFn: asking(() => client.commit({ accountId, repository, commit })),
    enabled: shown,
    staleTime: Infinity,
  });
}
const wholeFile = (client: Coding["client"], of: FileRef) =>
  queryOptions({
    queryKey: [WHOLE, of],
    queryFn: asking(() => client.file(of)),
    staleTime: Infinity,
    retry: false,
  });
export function useWholeFile(of: FileRef, shown: boolean) {
  const { client } = useCoding();
  return useQuery({ ...wholeFile(client, of), enabled: shown });
}
export const WHY_NO_TEXT: Readonly<Record<Extract<WholeFile, { _tag: "Other" }>["why"], string>> = {
  large: "This file is too long to show here.",
  noText: "This isn't a text file.",
};
/** For who wants to see more of a file than has changed. What was read a moment ago is not asked for again. */
export function useReadWhole() {
  const { client } = useCoding();
  const cache = useQueryClient();
  return (of: FileRef) => {
    const { queryKey } = wholeFile(client, of);
    const known = cache.getQueryData(queryKey);
    return (known === undefined ? client.file(of) : Effect.succeed(known)).pipe(
      Effect.tap((file) =>
        Effect.sync(() => {
          cache.setQueryData(queryKey, file);
        }),
      ),
      Effect.flatMap((file) =>
        file._tag === "Text"
          ? Effect.succeed({ now: file.text })
          : Effect.fail(new ForgeProblem({ reason: "Refused", detail: WHY_NO_TEXT[file.why] })),
      ),
    );
  };
}
export function useIssue(ref: ItemRef, shown: boolean) {
  const { client } = useCoding();
  return useQuery({
    queryKey: [ALL, "issue", ref],
    queryFn: asking(() => client.issue(ref)),
    enabled: shown,
    refetchInterval: LATER,
  });
}
/** Of something whose kind is known only when it is there. Unless it is shown, no host is asked, and it is what was read. */
export function useItem(ref: ItemRef, shown: boolean) {
  const pull = usePull(ref, shown && ref.kind === "pull");
  const issue = useIssue(ref, shown && ref.kind === "issue");
  return { item: pull.data ?? issue.data, status: issue.data?.status, error: pull.error ?? issue.error };
}
/** What each of these accounts finds on its host. Nothing is asked again by itself: hosts take few searches in a minute. */
export function useFound(searches: ReadonlyArray<{ readonly accountId: AccountId } & HostSearch>) {
  const { client } = useCoding();
  return useQueries({
    queries: searches.map((wanted) => ({
      queryKey: [FOUND, wanted],
      queryFn: asking(() => client.find(wanted)),
      staleTime: Infinity,
      retry: false,
    })),
  });
}
/** For who presses for it: what was found before may be another by now. */
export function useSearchAgain() {
  const cache = useQueryClient();
  return () => {
    void cache.invalidateQueries({ queryKey: [FOUND] });
  };
}
export function useCheckLog(of: RepositoryRef & { readonly check: string }, wanted: boolean) {
  const { client } = useCoding();
  const { accountId, repository, check } = of;
  return useQuery({
    queryKey: [ALL, "log", accountId, repository, check],
    queryFn: asking(() => client.checkLog({ accountId, repository, check })),
    enabled: wanted,
    staleTime: Infinity,
    retry: false,
  });
}

export function useRepositories(projectId: ProjectId, shown: boolean) {
  const { client } = useCoding();
  return useQuery({
    queryKey: [ALL, TOPICS.repositories, projectId],
    queryFn: asking(() => client.repositories({ projectId })),
    enabled: shown,
    // An account may have lost its access, and another one be taken.
    refetchInterval: LATER,
  });
}
export function usePulls(of: RepositoryRef | undefined, state: ItemList, shown: boolean) {
  const { client } = useCoding();
  return useQuery({
    queryKey: [ALL, "pulls", of, state],
    queryFn: of === undefined ? skipToken : asking(() => client.pulls({ ...of, state })),
    enabled: shown,
    refetchInterval: LATER,
  });
}
/** The open ones that the person has to do with, on all accounts, as they were read last. This asks no host. */
export function useMine() {
  const { client } = useCoding();
  return useQuery({ queryKey: [ALL, TOPICS.mine], queryFn: asking(() => client.mine()), ...told });
}
/** The same of issues. */
export function useMyIssues() {
  const { client } = useCoding();
  return useQuery({ queryKey: [ALL, TOPICS.myIssues], queryFn: asking(() => client.myIssues()), ...told });
}
export function useLookAtMyIssues() {
  const { client } = useCoding();
  useQuery({
    queryKey: [ALL, "look at my issues"],
    queryFn: asking(() => Effect.as(client.lookAtMyIssues(), null)),
    refetchInterval: LATER,
  });
}
/** Has their hosts asked again for as long as somebody looks at them. What is new is told. */
export function useLookAtMine() {
  const { client } = useCoding();
  useQuery({
    queryKey: [ALL, "look at mine"],
    queryFn: asking(() => Effect.as(client.lookAtMine(), null)),
    refetchInterval: LATER,
  });
}
export function useIssues(of: RepositoryRef | undefined, state: ItemList, shown: boolean) {
  const { client } = useCoding();
  return useQuery({
    queryKey: [ALL, "issues", of, state],
    queryFn: of === undefined ? skipToken : asking(() => client.issues({ ...of, state })),
    enabled: shown,
    refetchInterval: LATER,
  });
}

/** The accounts of a project on hosts whose issues are in no repository. */
export function useTrackers(projectId: ProjectId, shown: boolean) {
  const { client } = useCoding();
  return useQuery({
    queryKey: [ALL, "trackers", projectId],
    queryFn: asking(() => client.trackers({ projectId })),
    enabled: shown,
  });
}
/** The accounts that something can be searched with for the project. */
export function useSearchable(projectId: ProjectId) {
  const { client } = useCoding();
  return useQuery({
    queryKey: [ALL, "searchable", projectId],
    queryFn: asking(() => client.searchable({ projectId })),
  });
}
export function useProjects(accountId: AccountId, wanted: boolean) {
  const { client } = useCoding();
  return useQuery({
    queryKey: [ALL, "projects", accountId],
    queryFn: asking(() => client.projects({ accountId })),
    enabled: wanted,
    staleTime: 10 * LATER,
  });
}
export function useSearch(accountId: AccountId, wanted: IssueSearch, shown: boolean) {
  const { client } = useCoding();
  return useQuery({
    queryKey: [ALL, "search", accountId, wanted],
    queryFn: asking(() => client.search({ accountId, ...wanted })),
    enabled: shown,
    refetchInterval: LATER,
    // While somebody writes, what was found last is better than nothing.
    placeholderData: keepPreviousData,
  });
}
export function usePeople(ref: ItemRef, text: string, wanted: boolean) {
  const { client } = useCoding();
  return useQuery({
    queryKey: [ALL, "people", ref, text],
    queryFn: asking(() => client.people({ ref, text })),
    enabled: wanted,
    staleTime: LATER,
    placeholderData: keepPreviousData,
  });
}
/**
 * What the account may do in a repository; nothing while that is on its way. A page asks for it together with what it is
 * of, so that nothing comes or goes on it later.
 */
export function useAccess({ accountId, repository }: RepositoryRef): Access | undefined {
  const { client } = useCoding();
  const { data, isError } = useQuery({
    queryKey: [ALL, "access", accountId, repository],
    queryFn: asking(() => client.access({ accountId, repository })),
    staleTime: LATER,
  });
  return data ?? (isError ? "unknown" : undefined);
}
/** What the account may do with something. */
export function useRights(item: Pick<Pull | Issue, "ref" | "author">): Rights {
  const { account } = useForgeOf(item.ref);
  return rightsOf(item, account, useAccess(item.ref));
}
/** What the settings of a repository let one do with its pull requests. */
export function useTerms({ accountId, repository }: RepositoryRef, wanted: boolean) {
  const { client } = useCoding();
  return useQuery({
    queryKey: ["terms", ALL, accountId, repository],
    queryFn: asking(() => client.terms({ accountId, repository })),
    enabled: wanted,
    staleTime: SETTLED,
  });
}
/** Whether the branch of one that is over is still there. */
export function useHeadBranch({ ref: { accountId, repository }, head }: Pick<Pull, "ref" | "head">, wanted: boolean) {
  const { client } = useCoding();
  return useQuery({
    queryKey: branchKey({ accountId, repository, name: head }),
    queryFn: asking(() => client.headBranch({ accountId, repository, name: head })),
    enabled: wanted,
    staleTime: LATER,
  });
}
const branchKey = ({ accountId, repository, name }: RepositoryRef & { readonly name: string }) => [
  ALL,
  "head",
  accountId,
  repository,
  name,
];
function useBranchChange(isThere: boolean) {
  const { client } = useCoding();
  const cache = useQueryClient();
  return useChanging((branch: Asks<"deleteBranch">) =>
    (isThere ? client.restoreBranch(branch) : client.deleteBranch(branch)).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          cache.setQueryData<HeadBranch>(branchKey(branch), { commit: isThere ? branch.commit : null });
        }),
      ),
    ),
  );
}
export const useDeleteBranch = () => useBranchChange(false);
export const useRestoreBranch = () => useBranchChange(true);

/** Which files the account has seen, as its host keeps it for a commit. */
export function useSeenFiles(ref: ItemRef, commit: string, wanted: boolean) {
  const { client } = useCoding();
  return useQuery({
    queryKey: [ALL, "seen", ref, commit],
    queryFn: asking(() => client.seenFiles(ref)),
    enabled: wanted,
    staleTime: SETTLED,
    retry: false,
  });
}
/** It is shown as marked at once, and as it was if its host refuses. */
export function useMarkSeen(ref: ItemRef, commit: string) {
  const { client } = useCoding();
  const cache = useQueryClient();
  const key = [ALL, "seen", ref, commit];
  const put = (path: string, seen: Seen | undefined) => {
    cache.setQueryData<ReadonlyArray<SeenFile>>(key, (all = []) => [
      ...all.filter((file) => file.path !== path),
      ...(seen === undefined ? [] : [{ path, seen }]),
    ]);
  };
  return useChanging(({ path, isSeen }: { readonly path: string; readonly isSeen: boolean }) =>
    Effect.suspend(() => {
      const before = cache.getQueryData<ReadonlyArray<SeenFile>>(key)?.find((file) => file.path === path)?.seen;
      put(path, isSeen ? "seen" : undefined);
      return client.markSeen({ ref, path, isSeen }).pipe(
        Effect.tapError(() =>
          Effect.sync(() => {
            put(path, before);
          }),
        ),
      );
    }),
  );
}
/** Workflows that wait for a person before they run the code of a fork. */
export function useWaitingRuns(
  { ref: { accountId, repository }, commit }: Pick<Pull, "ref" | "commit">,
  wanted: boolean,
) {
  const { client } = useCoding();
  return useQuery({
    queryKey: [ALL, "waiting runs", accountId, repository, commit],
    queryFn: asking(() => client.waitingRuns({ accountId, repository, commit })),
    enabled: wanted,
    staleTime: LATER,
  });
}
/** Who has which reaction to a comment: asked for only as somebody points at them. */
export function useReactors(ref: ItemRef, comment: string, wanted: boolean) {
  const { client } = useCoding();
  return useQuery({
    queryKey: reactorsKey(ref, comment),
    queryFn: asking(() => client.reactors({ ref, comment })),
    enabled: wanted,
    staleTime: LATER,
  });
}
/** The labels that something there can have; `null` if any word is one. */
export function useLabels({ accountId, repository }: RepositoryRef, wanted: boolean) {
  const { client } = useCoding();
  return useQuery({
    queryKey: [ALL, "labels", accountId, repository],
    queryFn: asking(() => client.labels({ accountId, repository })),
    enabled: wanted,
    staleTime: LATER,
  });
}
export function useBranchesThere({ accountId, repository }: RepositoryRef, text: string, wanted: boolean) {
  const { client } = useCoding();
  return useQuery({
    queryKey: [ALL, "branches", accountId, repository, text],
    queryFn: asking(() => client.branchesThere({ accountId, repository, text })),
    enabled: wanted,
    staleTime: LATER,
    placeholderData: keepPreviousData,
  });
}
/** Puts a picture on the host, and answers with the address that shows it in a text there. */
export function usePutPicture(ref: ItemRef) {
  const { client } = useCoding();
  return (name: string, bytes: Uint8Array) => client.putPicture({ ref, name, bytes });
}
/** The hosts that a sign-in opens, asked anew. */
export function useSites(kind: ForgeKind, credential: CredentialRef | undefined) {
  const { client } = useCoding();
  return useQuery({
    queryKey: [ALL, "sites", kind, credential],
    queryFn: credential === undefined ? skipToken : asking(() => client.sites({ kind, credential })),
    retry: false,
  });
}

/** Changes something, and reads all again that hosts said. */
function useChange<Input, Output>(change: (client: Coding["client"], input: Input) => Effect.Effect<Output, Error>) {
  const { client } = useCoding();
  return usePluginChange(ALL, (input: Input) => change(client, input));
}
type Asks<Name extends keyof Coding["client"]> = Parameters<Coding["client"][Name]>[0];
export const useAddAccount = () => useChange((client, account: Asks<"addAccount">) => client.addAccount(account));
/** One after another, so that what was wrong is said of the first that did not work. */
export const useAddAccounts = () =>
  useChange(
    (client, { addresses, ...account }: Omit<Asks<"addAccount">, "address"> & { addresses: ReadonlyArray<string> }) =>
      Effect.forEach(addresses, (address) => client.addAccount({ ...account, address }), { discard: true }),
  );
export const useRemoveAccount = () =>
  useChange((client, account: Asks<"removeAccount">) => client.removeAccount(account));
export const useChoose = () => useChange((client, ref: Asks<"choose">) => client.choose(ref));
export const useLink = () => useChange((client, link: Asks<"link">) => client.link(link));
export const useUnlink = () => useChange((client, link: Asks<"unlink">) => client.unlink(link));
export const useWatch = () => useChange((client, watch: Asks<"watch">) => client.watch(watch));
export const useMove = () => useChange((client, move: Asks<"move">) => client.move(move));
export const useAssign = () => useChange((client, given: Asks<"assign">) => client.assign(given));
/**
 * Changes one thing, and reads again only that and what lists it: labels are turned on and off one after another. That is
 * done too where it is another one by now than the person has seen.
 */
function useChangeOf<Input extends { readonly ref: ItemRef }, Output>(
  change: (client: Coding["client"], input: Input) => Effect.Effect<Output, Error>,
) {
  const { client } = useCoding();
  const cache = useQueryClient();
  const readAgain = ({ ref }: Input) =>
    Effect.forEach(
      [[ref.kind, ref], ["pulls"], ["issues"], ["search"]],
      (key) => Effect.promise(() => cache.invalidateQueries({ queryKey: [ALL, ...key] })),
      { concurrency: "unbounded", discard: true },
    );
  return useChanging((input: Input) =>
    change(client, input).pipe(
      Effect.tap(() => readAgain(input)),
      // Why it was refused is said together with what is there now.
      Effect.tapError((error) =>
        isForgeProblem(error) && error.reason === "Changed" ? readAgain(input) : Effect.void,
      ),
    ),
  );
}
export const useUpdate = () => useChangeOf((client, wanted: Asks<"update">) => client.update(wanted));
export const useUpdateBranch = () => useChangeOf((client, how: Asks<"updateBranch">) => client.updateBranch(how));
export const useMergeLater = () => useChangeOf((client, wanted: Asks<"mergeLater">) => client.mergeLater(wanted));
export const useEditComment = () => useChangeOf((client, text: Asks<"editComment">) => client.editComment(text));
export const useDeleteComment = () => useChangeOf((client, of: Asks<"deleteComment">) => client.deleteComment(of));
export const useApproveRuns = () => useChange((client, runs: Asks<"approveRuns">) => client.approveRuns(runs));
export const useRevert = () => useChange((client, ref: Asks<"revert">) => client.revert(ref));
const reactorsKey = (ref: ItemRef, comment: string) => [ALL, "reactors", ref, comment];
const withoutNone = (all: ReadonlyArray<Reaction>) => all.filter(({ count }) => count > 0);
interface Reacting {
  readonly client: Coding["client"];
  readonly cache: QueryClient;
  readonly ref: ItemRef;
  readonly comment: string;
}
const reacted = Effect.fnUntraced(function* ({ client, cache, ref, comment }: Reacting, feeling: Feeling) {
  const key = reactorsKey(ref, comment);
  const known = cache.getQueryData<ReadonlyArray<Reactors>>(key) ?? (yield* client.reactors({ ref, comment }));
  const isOn = known.find((one) => one.feeling === feeling)?.isMine !== true;
  yield* client.react({ ref, comment, feeling, isOn });
  const counted = (one: Comment): Comment => {
    if (one.id !== comment) {
      return one;
    }
    const others = (one.reactions ?? []).filter((now) => now.feeling !== feeling);
    const count = (one.reactions ?? []).find((now) => now.feeling === feeling)?.count ?? 0;
    return { ...one, reactions: withoutNone([...others, { feeling, count: count + (isOn ? 1 : -1) }]) };
  };
  cache.setQueryData<Pull | Issue>([ALL, ref.kind, ref], (item) =>
    item === undefined
      ? undefined
      : {
          ...item,
          entries: item.entries.map((entry) =>
            entry._tag === "Discussion"
              ? { ...entry, comments: entry.comments.map(counted) }
              : { ...entry, comment: counted(entry.comment) },
          ),
        },
  );
  yield* Effect.promise(() => cache.invalidateQueries({ queryKey: key }));
  return isOn;
});
/** Adds a reaction of the person to a comment, or takes it away if it is there. What is shown follows without asking again. */
export function useReact(ref: ItemRef, comment: string) {
  const { client } = useCoding();
  const cache = useQueryClient();
  return useChanging((feeling: Feeling) => reacted({ client, cache, ref, comment }, feeling));
}
export const useSendReview = () => useChangeOf((client, review: Asks<"review">) => client.review(review));
/** Its host says only some seconds later that they run, and nothing of them until then. So they are shown as such at once. */
export function useRerun() {
  const { client } = useCoding();
  const cache = useQueryClient();
  return useChanging((wanted: Asks<"rerun">) =>
    client.rerun(wanted).pipe(
      Effect.tap((names) =>
        Effect.sync(() => {
          const isAgain = (check: Check) =>
            wanted.check === undefined ? hasFailed(check) && names.includes(check.name) : check.id === wanted.check;
          cache.setQueryData<Pull>([ALL, "pull", wanted.ref], (pull) =>
            pull === undefined
              ? undefined
              : {
                  ...pull,
                  checks: pull.checks.map((check) =>
                    isAgain(check) ? { ...check, state: "pending", took: null } : check,
                  ),
                },
          );
        }),
      ),
      Effect.tapError((error) =>
        isForgeProblem(error) && error.reason === "Changed"
          ? Effect.promise(() => cache.invalidateQueries({ queryKey: [ALL, "pull", wanted.ref] }))
          : Effect.void,
      ),
    ),
  );
}
export const useSay = () => useChange((client, said: Asks<"say">) => client.say(said));
export const useResolve = () => useChange((client, said: Asks<"resolve">) => client.resolve(said));
export const useMerge = () => useChange((client, merge: Asks<"merge">) => client.merge(merge));
