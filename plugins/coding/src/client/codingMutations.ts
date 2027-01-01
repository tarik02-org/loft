import { useChanging, usePluginChange } from "@loft/plugin/client/change";
import { useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import * as Effect from "effect/Effect";

import { hasFailed, isForgeProblem } from "../contract/Forge.ts";
import type {
  Check,
  Comment,
  Feeling,
  HeadBranch,
  Issue,
  ItemRef,
  Pull,
  Reaction,
  Reactors,
  Seen,
  SeenFile,
} from "../contract/Forge.ts";
import { ALL, useCoding } from "./codingContext.ts";
import type { Coding } from "./codingContext.ts";
import { branchKey, reactorsKey } from "./codingQueries.ts";

type Asks<Name extends keyof Coding["client"]> = Parameters<Coding["client"][Name]>[0];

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

/** Changes something, and reads all again that hosts said. */
function useChange<Input, Output>(change: (client: Coding["client"], input: Input) => Effect.Effect<Output, Error>) {
  const { client } = useCoding();
  return usePluginChange(ALL, (input: Input) => change(client, input));
}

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
        isForgeProblem(error) && error.reason._tag === "Changed" ? readAgain(input) : Effect.void,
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
        isForgeProblem(error) && error.reason._tag === "Changed"
          ? Effect.promise(() => cache.invalidateQueries({ queryKey: [ALL, "pull", wanted.ref] }))
          : Effect.void,
      ),
    ),
  );
}

export const useSay = () => useChange((client, said: Asks<"say">) => client.say(said));
export const useResolve = () => useChange((client, said: Asks<"resolve">) => client.resolve(said));
export const useMerge = () => useChange((client, merge: Asks<"merge">) => client.merge(merge));
