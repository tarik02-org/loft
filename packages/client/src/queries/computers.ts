import type { EnvironmentId, SaveEnvironment } from "@loft/domain/Environment";
import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { ask } from "@loft/plugin/host/ask";
import { useQuery } from "@tanstack/react-query";

import { useChange } from "#/queries/change.ts";
import { toldBy } from "#/queries/followChanges.ts";

/** Computers that call and that nobody has allowed. */
export const useWaitingComputers = () =>
  useQuery({ ...toldBy([...KEYS.computers, "waiting"]), queryFn: () => ask(loft["computers.waiting"]()) });

export const useRunningIn = (environmentId: EnvironmentId) =>
  useQuery({
    ...toldBy([...KEYS.runningIn, environmentId]),
    queryFn: () => ask(loft["terminals.running"]({ environmentId })),
  });

export const useAllowComputer = () =>
  useChange(
    (computer: Pick<SaveEnvironment, "name" | "zones"> & { readonly key: string }) => loft["computers.allow"](computer),
    { reads: [KEYS.environments, KEYS.computers] },
  );

export const useDenyComputer = () =>
  useChange((key: string) => loft["computers.deny"]({ key }), { reads: [KEYS.computers] });

export const usePauseComputer = () =>
  useChange(
    ({ environmentId, word }: { readonly environmentId: EnvironmentId; readonly word: "pause" | "resume" | "stop" }) =>
      loft[`computers.${word}`]({ environmentId }),
    { reads: [KEYS.computers] },
  );

export const useNewKey = () =>
  useChange((environmentId: EnvironmentId) => loft["computers.newKey"]({ environmentId }), {
    reads: [KEYS.computers],
  });

/** What has become of the command that adds a computer. */
export const useInvitation = () =>
  useQuery({ ...toldBy([...KEYS.computers, "invitation"]), queryFn: () => ask(loft["computers.invitation"]()) });

/** `isBrought` where the desktop app has the program, and nobody gets it from Loft. */
export const useInvite = () =>
  useChange((isBrought: boolean) => loft["computers.invite"]({ isBrought }), { reads: [KEYS.computers] });

export const useUninvite = () => useChange(() => loft["computers.uninvite"](), { reads: [KEYS.computers] });
