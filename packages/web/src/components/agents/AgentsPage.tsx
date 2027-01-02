import { EFFORTS } from "@loft/client/models/efforts";
import { modelFor } from "@loft/client/models/modelChoice";
import { useAddAgent, useRemoveAgent } from "@loft/client/queries/agents";
import { useAgents, useLevels, useModels, useProfiles, useProjects, useZones } from "@loft/client/queries/lists";
import { LONGEST_NAME } from "@loft/domain/Agent";
import type { Agent } from "@loft/domain/Agent";
import { levelNamed } from "@loft/domain/Level";
import { PAGES } from "@loft/domain/settingsPages";
import { ALL_ZONES, zonesSaid } from "@loft/domain/Zones";
import { ListSearch } from "@loft/plugin/kit/ListSearch";
import { FormDialog } from "@loft/ui/dialogs";
import { Field, text } from "@loft/ui/fields";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { Things } from "@loft/ui/Things";
import * as SearchWords from "@loft/utils/SearchWords";
import { useNavigate } from "@tanstack/react-router";
import { UserRoundIcon } from "lucide-react";
import { useState } from "react";

import { thingsOf } from "#/components/frame/page.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { agentPage } from "#/components/frame/SettingsLink.tsx";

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

export const DELETES = "Nobody can choose it any more. Threads that have it go on with what it says now.";

/** All that one of them needs is a name. The rest is said on its page, where each change is kept at once. */
function NewAgent({ onClose }: { readonly onClose: () => void }) {
  const add = useAddAgent();
  const navigate = useNavigate();
  return (
    <FormDialog
      title="New agent"
      description="What it does, and how, you say on its page."
      action="Create"
      onClose={onClose}
      onSubmit={(form) => add.mutateAsync(text(form, "name")).then(({ id }) => navigate(agentPage(id)))}
    >
      <Field label="Name" name="name" required maxLength={LONGEST_NAME} placeholder="Reviewer" />
    </FormDialog>
  );
}

function Agents() {
  const agents = useAgents();
  const facts = useFacts();
  const remove = useRemoveAgent();
  const navigate = useNavigate();
  const isSearched = useIsSearched();
  const [query, setQuery] = useState("");
  const words = isSearched ? [] : SearchWords.of(query);
  const listed = agents.filter((agent) => SearchWords.areIn(`${agent.name} ${facts(agent)}`, words));

  return (
    <Things
      compact
      id={null}
      title="Agents"
      description="Who does the work: instructions, a model, equipment and limits, under a name."
      learnMore="You choose one for a thread, beside the model. Other agents can give work to those that are for subagents. An agent can only narrow what a place allows, never widen it."
      empty={agents.length === 0 ? "No agents yet. Threads work without one." : "No results"}
      filter={
        agents.length > 0 && (
          <ListSearch what="agents" words={query} onWords={setQuery} groups={[]} chosen={[]} onChoose={() => {}} />
        )
      }
      things={listed}
      keyOf={({ id }) => id}
      nameOf={({ name }) => name}
      iconOf={() => UserRoundIcon}
      detail={facts}
      onOpen={({ id }) => {
        void navigate(agentPage(id));
      }}
      dialog={(_agent, onClose) => <NewAgent onClose={onClose} />}
      removes="Delete"
      warning={() => DELETES}
      onRemove={({ id }) => remove.mutateAsync(id)}
    />
  );
}

export const agentsPage: OwnPage = {
  ...PAGES.agents,
  icon: UserRoundIcon,
  Things: thingsOf(useAgents, (agents) =>
    agents.map(({ id, name, description }) => ({
      key: id,
      title: name,
      ...(description === undefined ? {} : { detail: description }),
    })),
  ),
  body: Agents,
};
