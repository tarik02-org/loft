import type { Agent, AgentChange } from "@loft/domain/Agent";
import type { AgentId } from "@loft/domain/AgentId";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";

export const useAddAgent = () =>
  useChange((name: string) => loft["agents.create"]({ name, uses: ["thread", "subagent"], settings: {} }), {
    reads: [KEYS.agents],
  });

const changed = ({ projectId, zones, ...agent }: Agent, { scope, description, ...change }: AgentChange): Agent => {
  const { description: before, ...others } = agent;
  const next = description === undefined ? before : (description ?? undefined);
  return {
    ...others,
    ...change,
    ...(next === undefined ? {} : { description: next }),
    ...(scope ?? { ...(projectId === undefined ? {} : { projectId }), ...(zones === undefined ? {} : { zones }) }),
  };
};

/** What an agent is, each change of which is kept at once, and shown while it is saved. */
export function useAgentChange(agent: Agent) {
  const save = useChange((change: AgentChange) => loft["agents.update"]({ agentId: agent.id, ...change }), {
    reads: [KEYS.agents],
    scope: `agent ${agent.id}`,
  });
  // What is still on its way goes along, or it would not be shown until the list is read.
  const withPending = (change: AgentChange) => (save.isPending ? { ...save.variables, ...change } : change);
  return {
    shown: changed(agent, withPending({})),
    change: (change: AgentChange) => save.mutateAsync(withPending(change)),
    error: save.error,
  };
}

export const useRemoveAgent = () =>
  useChange((agentId: AgentId) => loft["agents.remove"]({ agentId }), { reads: [KEYS.agents] });
