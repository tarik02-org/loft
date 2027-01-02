import type { SaveAgent } from "@loft/domain/Agent";
import type { AgentId } from "@loft/domain/AgentId";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";

export const useSaveAgent = () =>
  useChange(
    ({ id, ...agent }: SaveAgent & { readonly id?: AgentId | undefined }) =>
      id === undefined ? loft["agents.create"](agent) : loft["agents.update"]({ agentId: id, ...agent }),
    { reads: [KEYS.agents] },
  );

export const useRemoveAgent = () =>
  useChange((agentId: AgentId) => loft["agents.remove"]({ agentId }), { reads: [KEYS.agents] });
