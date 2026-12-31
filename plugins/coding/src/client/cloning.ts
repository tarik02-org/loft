import { CredentialRef } from "@loft/domain/Credential";
import type { EnvironmentId } from "@loft/domain/Environment";
import { asking } from "@loft/plugin/client/ask";
import { useChanging } from "@loft/plugin/client/change";
import { usePreference } from "@loft/plugin/client/view";
import type { Reason } from "@loft/utils/Reason";
import * as Schema from "effect/Schema";
import { skipToken, useQuery } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { hostOf, isOverSsh, overHttps, pastedIn } from "../Clone.ts";
import type { CloneStep, NewClone, Pasted } from "../Clone.ts";
import { useCoding, useOverview } from "./coding.ts";

/** Whoever comes back to them in this time is not made to wait again. */
const FRESH_MILLISECONDS = 60_000;

/** The repositories that the accounts can clone. */
export function useCloneable() {
  const { client } = useCoding();
  return useQuery({
    queryKey: ["coding/cloneable"],
    queryFn: asking(() => client.cloneable()),
    staleTime: FRESH_MILLISECONDS,
    retry: false,
  });
}

/** Hosts whose repositories are known by their addresses: those of accounts, and the public ones. */
function useHosts() {
  const { accounts, forges, forgeOf } = useOverview();
  const own = accounts.map(({ kind, address }) => ({ address, repositories: forgeOf(kind)?.repositories }));
  return { own, all: [...own, ...forges] };
}

/** The repository whose address somebody has written; nothing if it is none. */
export const usePasted = (words: string): Pasted | undefined => pastedIn(words, useHosts().all);

/** Where an account signs in to the repository of an address over SSH, if one is on its host. */
export function useOverHttps(remote: string | undefined): Pasted | undefined {
  const { own } = useHosts();
  return remote === undefined || !isOverSsh(remote) ? undefined : overHttps(remote, own);
}

const HostKeys = Schema.Record(Schema.String, CredentialRef);
const NO_KEYS: typeof HostKeys.Type = {};
/** The SSH keys that the person took last, by the hosts. They are remembered for this alone, which allows nothing. */
export function useLastKeys() {
  const [byHost, setByHost] = usePreference("coding/clone-keys", HostKeys, NO_KEYS);
  return {
    lastFor: (remote: string | undefined) =>
      remote === undefined || !isOverSsh(remote) ? undefined : byHost[hostOf(remote)],
    remember: ({ remote, key }: Pick<NewClone, "remote" | "key">) => {
      if (key !== undefined && isOverSsh(remote)) {
        setByHost((all) => ({ ...all, [hostOf(remote)]: key }));
      }
    },
  };
}

const Folders = Schema.Record(Schema.String, Schema.String);
const NO_FOLDERS: typeof Folders.Type = {};
/** The folder that the person cloned into last, by the environments. */
export function useLastFolders() {
  const [byEnvironment, setByEnvironment] = usePreference("coding/clone-folders", Folders, NO_FOLDERS);
  return {
    lastAt: (environmentId: EnvironmentId) => byEnvironment[environmentId],
    remember: ({ environmentId, folder }: Pick<NewClone, "environmentId" | "folder">) => {
      setByEnvironment((all) => ({ ...all, [environmentId]: folder }));
    },
  };
}

/** The SSH keys that can be chosen from for an environment, once one is needed. */
export function useKeysThere(environmentId: EnvironmentId, isNeeded: boolean) {
  const { client } = useCoding();
  return useQuery({
    queryKey: ["coding/keys", environmentId],
    queryFn: asking(() => client.keysThere({ environmentId })),
    enabled: isNeeded,
    retry: false,
  }).data;
}

/** The branches of the repository that is chosen; nothing while it is not known, or cannot be, what there is. */
export function useBranches(environmentId: EnvironmentId, remote: string | undefined, key: CredentialRef | undefined) {
  const { client } = useCoding();
  const { data, error, isFetching } = useQuery({
    queryKey: ["coding/branches", environmentId, remote, key],
    queryFn:
      remote === undefined
        ? skipToken
        : asking(() => client.branches({ environmentId, remote, ...(key === undefined ? {} : { key }) })),
    staleTime: FRESH_MILLISECONDS,
    retry: false,
  });
  return { refs: data, error, isAsking: isFetching };
}

export type Working = Extract<CloneStep, { readonly _tag: "Works" }>;

/** Clones it, says how far it is, and has `use` take the folder, whose answer is that of all. */
export function useClone<Next>(onStep: (step: Working) => void, use: (path: string) => Effect.Effect<Next, Reason>) {
  const { client } = useCoding();
  const keys = useLastKeys();
  const folders = useLastFolders();
  return useChanging((wanted: NewClone) =>
    client.clone(wanted).pipe(
      Stream.tap((step) =>
        Effect.sync(() => {
          if (step._tag === "Works") {
            onStep(step);
          }
        }),
      ),
      Stream.filter((step) => step._tag === "Cloned"),
      Stream.runHead,
      Effect.flatMap(Effect.fromOption),
      Effect.flatMap(({ path }) => {
        keys.remember(wanted);
        folders.remember(wanted);
        return use(path);
      }),
    ),
  );
}
