import { EnvironmentUnavailable, untrustedIn } from "@loft/domain/Environment";
import type * as Environment from "@loft/domain/Environment";
import { ask } from "@loft/plugin/host/ask";
import { skipToken, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { queryClient } from "#/connection/client.ts";
import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";
import { toldBy } from "#/queries/followChanges.ts";

export const useSaveEnvironment = () =>
  useChange(
    ({ id, ...environment }: Environment.SaveEnvironment & { readonly id?: Environment.EnvironmentId | undefined }) =>
      id === undefined
        ? loft["environments.create"](environment)
        : loft["environments.update"]({ environmentId: id, ...environment }),
    { reads: [KEYS.environments, KEYS.machines] },
  );

export const useRemoveEnvironment = () =>
  useChange((environmentId: Environment.EnvironmentId) => loft["environments.remove"]({ environmentId }), {
    reads: [KEYS.environments, KEYS.machines],
  });

/** Who is in one by `loft ssh` now. */
export const useVisits = () =>
  useQuery({ ...toldBy(KEYS.visits), queryFn: () => ask(loft["environments.visits"]()) }).data ?? NOBODY;
const NOBODY: ReadonlyArray<Environment.Visit> = [];

/** Longer than this nobody waits who has pressed something. */
const PATIENCE = "3 seconds";
/** Where somebody begins who opens an environment and says no folder. Nothing if it does not answer now. */
export const folderToBegin = ({ id, folder = "~" }: Environment.Environment): Effect.Effect<string | undefined> =>
  folder.startsWith("~")
    ? environmentStatus(id).pipe(
        Effect.timeout(PATIENCE),
        Effect.map(({ home }) => `${home}${folder.slice(1)}`),
        Effect.orElseSucceed(() => undefined),
      )
    : Effect.succeed(folder);

type Unreachable = ReadonlyArray<Environment.EnvironmentId>;
const isUnavailable = Schema.is(EnvironmentUnavailable);

/** Remember what the last operation told us. The sidebar must not probe hosts. */
export const onHost = <A, E>(id: Environment.EnvironmentId, operation: Effect.Effect<A, E>) => {
  const note = (down: boolean) =>
    Effect.sync(() => {
      queryClient.setQueryData<Unreachable>(KEYS.unreachable, (known = []) => {
        if (known.includes(id) === down) {
          return known;
        }
        return down ? [...known, id] : known.filter((one) => one !== id);
      });
    });

  return operation.pipe(
    Effect.tap(() => note(false)),
    Effect.tapError((error) => (isUnavailable(error) ? note(error.reason._tag === "Unreachable") : Effect.void)),
  );
};

export const useUnreachableHosts = () =>
  useQuery<Unreachable>({ queryKey: KEYS.unreachable, queryFn: skipToken }).data ?? [];

const environmentStatus = (environmentId: Environment.EnvironmentId) =>
  onHost(environmentId, loft["environments.status"]({ environmentId }));

export const scanHostKey = (environmentId: Environment.EnvironmentId) =>
  ask(loft["environments.hostKey"]({ environmentId }));

/** Asks again for what did not reach an environment, by its name, as nobody had trusted its host key. */
export function useAskAgain() {
  const cache = useQueryClient();
  return (name: string) => {
    void cache.refetchQueries({ predicate: ({ state }) => untrustedIn(state.error) === name });
  };
}

/** Trusts the key of a host and connects to it. What did not reach it before for that reason is asked for again. */
export function useTrustHostKey({ id, name }: Pick<Environment.Environment, "id" | "name">) {
  const askAgain = useAskAgain();
  return useMutation({
    mutationFn: (key: Environment.HostKey) =>
      ask(Effect.andThen(loft["environments.trustHostKey"]({ environmentId: id, ...key }), environmentStatus(id))),
    onSuccess: () => {
      askAgain(name);
    },
  });
}

/** Which of these cannot be reached now, as nobody has trusted their host keys: by their names. */
export const useUntrusted = (environments: ReadonlyArray<Pick<Environment.Environment, "id">>): ReadonlyArray<string> =>
  useQueries({
    queries: environments.map(({ id }) => ({
      ...toldBy([...KEYS.environmentStatus, id]),
      queryFn: () => ask(environmentStatus(id)),
      // Asked anew for whoever comes to look, as nobody tells when a host is gone.
      gcTime: 0,
      retry: false,
    })),
    combine: (all) => all.flatMap(({ error }) => untrustedIn(error) ?? []),
  });
