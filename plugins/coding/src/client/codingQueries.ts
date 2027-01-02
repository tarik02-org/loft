import type { CredentialRef } from "@loft/domain/Credential";
import type { ProjectId } from "@loft/domain/Project";
import { asking } from "@loft/plugin/client/ask";
import {
  hashKey,
  keepPreviousData,
  queryOptions,
  skipToken,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import { useState } from "react";

import { ForgeProblem } from "../contract/Forge.ts";
import type {
  Access,
  AccountId,
  CommitRange,
  CommitRef,
  FileRef,
  ForgeKind,
  Issue,
  IssueItem,
  IssueSearch,
  ItemList,
  ItemRef,
  Pull,
  PullItem,
  RepositoryRef,
  WholeFile,
} from "../contract/Forge.ts";
import type { HostSearch } from "../contract/finding.ts";
import { rightsOf } from "../contract/rights.ts";
import type { Rights } from "../contract/rights.ts";
import { TOPICS } from "../topics.ts";
import { ALL, FOUND, LATER, SETTLED, SOON, WHOLE, told, useCoding } from "./codingContext.ts";
import type { Coding } from "./codingContext.ts";
import { useForgeOf } from "./codingLinks.ts";

export const branchKey = ({ accountId, repository, name }: RepositoryRef & { readonly name: string }) => [
  ALL,
  "head",
  accountId,
  repository,
  name,
];

export const reactorsKey = (ref: ItemRef, comment: string) => [ALL, "reactors", ref, comment];

export const WHY_NO_TEXT: Readonly<Record<Extract<WholeFile, { _tag: "Other" }>["why"], string>> = {
  large: "This file is too long to show here.",
  noText: "This isn't a text file.",
};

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

export function usePushes({ ref, commit }: Pull, isOpen: boolean) {
  const { client } = useCoding();
  return useQuery({
    queryKey: [ALL, "pushes", ref, commit],
    queryFn: asking(() => client.pushes(ref)),
    enabled: isOpen,
    retry: false,
  });
}

export function useComparison(ref: ItemRef, range: CommitRange | undefined, shown: boolean) {
  const { client } = useCoding();
  return useQuery({
    queryKey: [ALL, "compare", ref, range],
    queryFn: range === undefined ? skipToken : asking(() => client.compare({ ref, range })),
    enabled: shown && range !== undefined,
    staleTime: Infinity,
    retry: false,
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
          : Effect.fail(new ForgeProblem({ reason: { _tag: "Refused" }, detail: WHY_NO_TEXT[file.why] })),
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

export function useRepositories(projectId: ProjectId | undefined, shown: boolean) {
  const { client } = useCoding();
  return useQuery({
    queryKey: [ALL, TOPICS.repositories, projectId],
    queryFn: projectId === undefined ? skipToken : asking(() => client.repositories({ projectId })),
    enabled: shown,
    // An account may have lost its access, and another one be taken.
    refetchInterval: LATER,
  });
}

const pullsOf = (client: Coding["client"], of: RepositoryRef | undefined, state: ItemList) =>
  queryOptions({
    queryKey: [ALL, "pulls", of, state],
    queryFn: of === undefined ? skipToken : asking(() => client.pulls({ ...of, state })),
  });
const issuesOf = (client: Coding["client"], of: RepositoryRef | undefined, state: ItemList) =>
  queryOptions({
    queryKey: [ALL, "issues", of, state],
    queryFn: of === undefined ? skipToken : asking(() => client.issues({ ...of, state })),
  });

export function usePulls(of: RepositoryRef | undefined, state: ItemList, shown: boolean) {
  const { client } = useCoding();
  return useQuery({ ...pullsOf(client, of, state), enabled: shown, refetchInterval: LATER });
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
  return useQuery({ ...issuesOf(client, of, state), enabled: shown, refetchInterval: LATER });
}

/**
 * The open ones of several repositories, which are asked for at most once a minute, and apart from those the lists that
 * were at hand as this was shown first: they stay as they were, so that nobody sees them move.
 */
export function useOpenItems(repositories: ReadonlyArray<{ readonly of: RepositoryRef; readonly hasIssues: boolean }>) {
  const { client } = useCoding();
  const cache = useQueryClient();
  const [atHand] = useState(() =>
    [
      ...cache.getQueriesData<ReadonlyArray<PullItem>>({ queryKey: [ALL, "pulls"] }),
      ...cache.getQueriesData<ReadonlyArray<IssueItem>>({ queryKey: [ALL, "issues"] }),
    ].flatMap(([key, items]) => (items === undefined ? [] : [{ key: hashKey(key), items }])),
  );
  const wanted = repositories.flatMap(({ of, hasIssues }) => [
    { of, query: pullsOf(client, of, "open") },
    ...(hasIssues ? [{ of, query: issuesOf(client, of, "open") }] : []),
  ]);
  const answers = useQueries({
    queries: wanted.map(({ query }) => ({ ...query, staleTime: LATER, retry: false })),
  });
  return {
    atHand: atHand.flatMap(({ items }): ReadonlyArray<PullItem | IssueItem> => items),
    later: wanted.flatMap(({ of, query }, at) => {
      const answer = answers[at];
      return answer === undefined || atHand.some(({ key }) => key === hashKey(query.queryKey))
        ? []
        : [
            {
              accountId: of.accountId,
              at: answer.dataUpdatedAt,
              items: answer.data ?? [],
              isPending: answer.isPending,
              error: answer.error,
            },
          ];
    }),
  };
}

/** What has a number in each of these repositories. */
export function useNumbered(items: ReadonlyArray<RepositoryRef & { readonly number: number }>) {
  const { client } = useCoding();
  return useQueries({
    queries: items.map((of) => ({
      queryKey: [FOUND, "number", of],
      queryFn: asking(() => client.numbered(of)),
      staleTime: LATER,
      retry: false,
    })),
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

/** Whether its host would merge it later, which also depends on what is in the way. */
export function useTerms({ ref, commit, merging }: Pick<Pull, "ref" | "commit" | "merging">, wanted: boolean) {
  const { client } = useCoding();
  return useQuery({
    queryKey: [ALL, "terms", ref, commit, merging],
    queryFn: asking(() => client.terms(ref)),
    enabled: wanted,
    staleTime: LATER,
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
