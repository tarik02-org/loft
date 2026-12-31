import type { CallId } from "@loft/domain/CallId";
import type { EnvironmentId } from "@loft/domain/Environment";
import type * as Project from "@loft/domain/Project";
import type * as Terminal from "@loft/domain/Terminal";
import type * as Thread from "@loft/domain/Thread";
import { ask } from "@loft/plugin/host/ask";
import { useQuery } from "@tanstack/react-query";
import * as Effect from "effect/Effect";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";
import { toldBy } from "#/queries/followChanges.ts";

/** The terminal an agent's call ran in; none for one in the project's own files. */
export const findCommandTerminal = (threadId: Thread.ThreadId, callId: CallId) =>
  Effect.map(loft["terminals.commands"]({ threadId }), (terminals) =>
    terminals.find((terminal) => terminal.callId === callId),
  );

/** Those that some calls of an agent run in, by the calls. Asked anew only as others are asked for. */
export const useCommandTerminals = (
  threadId: Thread.ThreadId,
  callIds: ReadonlyArray<CallId>,
): ReadonlyMap<CallId, Terminal.Terminal> => {
  const { data = [] } = useQuery({
    queryKey: ["terminals", "commands", threadId, ...callIds.toSorted()],
    queryFn: () => ask(loft["terminals.commands"]({ threadId })),
    enabled: callIds.length > 0,
    staleTime: Infinity,
  });
  return new Map(data.flatMap((terminal) => (terminal.callId === null ? [] : [[terminal.callId, terminal]])));
};

/** Whether something would be lost with a shell. So it is taken where nobody can tell. */
export const isAtWork = (terminalId: Terminal.TerminalId) =>
  Effect.orElseSucceed(loft["terminals.atWork"]({ terminalId }), () => true);

/** Nothing without a project. */
export const useShells = (projectId: Project.ProjectId | undefined) =>
  useQuery({
    ...toldBy([...KEYS.shells, projectId]),
    queryFn: () => (projectId === undefined ? [] : ask(loft["terminals.shells"]({ projectId }))),
  }).data;

export const useOpenShell = (projectId: Project.ProjectId) =>
  useChange((terminal: Terminal.OpenTerminal) => loft["terminals.open"]({ projectId, ...terminal }), {
    reads: [KEYS.shells],
  });

export const useOpenProjectShell = () =>
  useChange(
    (terminal: { readonly projectId: Project.ProjectId } & Terminal.OpenTerminal) => loft["terminals.open"](terminal),
    {
      reads: [KEYS.shells],
    },
  );

export const useOpenAloneShell = () =>
  useChange((environmentId: EnvironmentId) => loft["terminals.openAlone"]({ environmentId }), { reads: [] });

export const useCloseAloneShell = () =>
  useChange((environmentId: EnvironmentId) => loft["terminals.closeAlone"]({ environmentId }), { reads: [] });

export const useCloseTerminal = () =>
  // One that has ended by itself meanwhile is what was wanted.
  useChange(
    (terminalId: Terminal.TerminalId) =>
      loft["terminals.close"]({ terminalId }).pipe(Effect.catchTag("NotFound", () => Effect.void)),
    {
      reads: [KEYS.shells],
    },
  );

/** What a terminal says below what was printed, once its program is over. */
export const endedMessage = ({ state, exitCode }: Terminal.TerminalEnded, whenLost: string): string =>
  state === "lost" ? whenLost : exitCode === null ? "Killed" : `Exit code ${exitCode}`;
