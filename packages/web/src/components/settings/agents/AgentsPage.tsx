import { EFFORTS } from "@loft/client/models/efforts";
import { modelFor } from "@loft/client/models/modelChoice";
import { useRemoveAgent } from "@loft/client/queries/agents";
import { useAgents, useLevels, useModels, useProfiles, useProjects, useZones } from "@loft/client/queries/lists";
import type { Agent } from "@loft/domain/Agent";
import { levelNamed } from "@loft/domain/Level";
import { ALL_ZONES, zonesSaid } from "@loft/domain/Zones";
import { Things } from "@loft/ui/Things";
import { UserRoundIcon } from "lucide-react";

import { thingsOf } from "#/components/frame/page.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { AgentDialog } from "#/components/settings/agents/AgentDialog.tsx";

/** What a row says of an agent, where each fact has to say what it is. */
function useFacts() {
  const zones = useZones();
  const projects = useProjects();
  const models = useModels();
  const profiles = useProfiles();
  const levels = useLevels();

  return ({ description, uses, projectId, zones: within = ALL_ZONES, settings }: Agent): string => {
    const { model, effort, level } = settings;
    const named =
      typeof model === "object"
        ? profiles.find(({ id }) => id === model.profile)?.name
        : modelFor(models, model, undefined)?.name;
    const place =
      projectId === undefined
        ? zonesSaid(within, zones)
        : `the project ${projects.find(({ id }) => id === projectId)?.name ?? "that was removed"}`;
    return [
      ...(description === undefined ? [] : [description]),
      `For ${uses.length === 2 ? "threads and subagents" : uses.includes("thread") ? "threads" : "subagents"}`,
      ...(zones.length < 2 && projectId === undefined ? [] : [`In ${place.replace(/^All/u, "all")}`]),
      ...(model === undefined
        ? []
        : [`Uses ${named ?? "a model that is not available"}${effort === undefined ? "" : ` (${EFFORTS[effort]})`}`]),
      ...(level === undefined ? [] : [`At most ${levelNamed(levels, level).name}`]),
    ].join(" · ");
  };
}

function Agents() {
  const agents = useAgents();
  const facts = useFacts();
  const remove = useRemoveAgent();
  return (
    <Things
      id={null}
      title="Agents"
      description="Who does the work: instructions, a model, equipment and limits, under a name."
      learnMore="You choose one for a thread, beside the model. Other agents can give work to those that are for subagents. An agent can only narrow what a place allows, never widen it."
      empty="No agents yet. Threads work without one."
      things={agents}
      keyOf={({ id }) => id}
      nameOf={({ name }) => name}
      detail={facts}
      dialog={(agent, onClose) => <AgentDialog agent={agent} onClose={onClose} />}
      removes="Delete"
      warning={() => "Nobody can choose it any more. Threads that have it go on with what it says now."}
      onRemove={({ id }) => remove.mutateAsync(id)}
    />
  );
}

export const agentsPage: OwnPage = {
  name: "agents",
  title: "Agents",
  icon: UserRoundIcon,
  words: "agent subagent role persona instructions reviewer delegate custom",
  Things: thingsOf(useAgents, (agents) =>
    agents.map(({ id, name, description }) => ({
      key: id,
      title: name,
      ...(description === undefined ? {} : { detail: description }),
    })),
  ),
  body: Agents,
};
