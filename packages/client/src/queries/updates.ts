import type { Proof } from "@loft/domain/Auth";
import type { UpdatableId } from "@loft/domain/Updatable";
import type { RestartMode, UpdateMode } from "@loft/domain/Update";
import { ask } from "@loft/plugin/host/ask";
import { useQuery } from "@tanstack/react-query";
import * as Duration from "effect/Duration";

import { KEYS } from "#/connection/keys.ts";
import { client, run } from "#/connection/client.ts";
import { loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";

/** As often as the server looks itself, and while somebody looks or waits for it. */
const SELDOM = Duration.toMillis("5 minutes");
const OFTEN = Duration.toMillis("2 seconds");

/** Whether there is a newer version of Loft, and what became of the last one. */
export const useUpdateState = ({ isLookedAt = false } = {}) =>
  useQuery({
    queryKey: KEYS.updateState,
    queryFn: () => ask(loft["updates.state"]()),
    refetchInterval: ({ state }) => (isLookedAt || state.data?.isUpdating === true ? OFTEN : SELDOM),
  });

const READS = [KEYS.updatables, KEYS.updateState, KEYS.computers];

/** Has the server look now. */
export const useCheckForUpdate = () => useChange(() => loft["updates.check"](), { reads: READS, scope: "update" });

/** All that Loft works with and that has versions, and what becomes of a newer one. */
export const useUpdatables = ({ isLookedAt = false } = {}) =>
  useQuery({
    queryKey: KEYS.updatables,
    queryFn: () => ask(loft["updates.list"]()),
    refetchInterval: ({ state }) =>
      isLookedAt || state.data?.things.some(({ doing }) => doing !== null) === true ? OFTEN : SELDOM,
  });

/** Updates one, once no agent would lose something by it. With `isNow` it waits for none. */
export const useStartUpdate = () =>
  useChange(
    ({ id, isNow = false }: { readonly id: UpdatableId; readonly isNow?: boolean }) =>
      loft["updates.start"]({ id, isNow }),
    { reads: READS },
  );

export const useStartAllUpdates = () => useChange(() => loft["updates.startAll"](), { reads: READS });

/** What becomes of newer versions of a kind. */
export const useSayOfUpdates = () =>
  useChange((said: { readonly kind: string; readonly mode: UpdateMode }) => loft["updates.say"](said), {
    reads: [KEYS.updatables, KEYS.settings],
    scope: "say of updates",
  });

export const useRestartServer = () =>
  useChange((request: { readonly server: string; readonly mode: RestartMode }) => loft["updates.restart"](request), {
    reads: READS,
    scope: "update",
  });

export const useGoBack = () =>
  useChange(() => loft["updates.goBack"](), { reads: [KEYS.updateState], scope: "update" });

export const useIsDeveloperMode = (): boolean => useUpdateState().data?.isDeveloperMode === true;

/** Turns developer mode on with what shows that it is the person, and off without. */
export const useDeveloperMode = () =>
  useChange(
    (proof: Proof | undefined) =>
      run(proof === undefined ? client.developerMode.turnOff() : client.developerMode.turnOn({ payload: { proof } })),
    { reads: [KEYS.updateState] },
  );

/** Whether a person is to be told of something newer, of a kind for which they want that. */
export const useHasNewer = (): boolean => {
  const { kinds = [], things = [] } = useUpdatables().data ?? {};
  const told = new Set(kinds.flatMap(({ id, mode }) => (mode === "tell" || mode === "varies" ? [id] : [])));
  return things.some(({ kind, newer, doing }) => newer !== null && doing === null && told.has(kind));
};
