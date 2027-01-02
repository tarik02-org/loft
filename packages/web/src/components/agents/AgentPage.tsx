import { useRemoveAgent } from "@loft/client/queries/agents";
import { useAgents } from "@loft/client/queries/lists";
import type { Agent } from "@loft/domain/Agent";
import type { AgentId } from "@loft/domain/AgentId";
import { AppPage } from "@loft/ui/AppPage";
import { Button } from "@loft/ui/button";
import { MenuButton } from "@loft/ui/ContextMenu";
import { ConfirmDialog, DialogPresence } from "@loft/ui/dialogs";
import { OpenSource } from "@loft/ui/settingsLayout";
import { ChangedContext, PageAroundContext, SearchedContext } from "@loft/ui/settingsSearch";
import { useNavigate } from "@tanstack/react-router";
import { EllipsisIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { AboutAgent } from "#/components/agents/AboutAgent.tsx";
import { DELETES } from "#/components/agents/AgentsPage.tsx";
import { AgentFields } from "#/components/agents/AgentFields.tsx";
import { Missing } from "#/components/frame/PageTrouble.tsx";
import { SettingsLink, toSettings } from "#/components/frame/SettingsLink.tsx";
import { ChangedButton, NoneFound, NOTHING_CHANGED } from "#/components/settings/onlyChanged.tsx";
import { AgentPlace, EditingPlace } from "#/components/settings/place.tsx";
import { useOpenSource } from "#/components/settings/useOpenSource.ts";

const AROUND = { words: "", isPart: true };
/** Without words, sections that have nothing left are gone too. */
const ONLY_CHANGED = { words: [], around: "", isWhole: false };

/** An agent: what it is, and what it changes where it works. */
export function AgentPage({ id }: { readonly id: AgentId }) {
  const agent = useAgents().find((one) => one.id === id);
  const navigate = useNavigate();
  const remove = useRemoveAgent();
  const [isLeaving, setIsLeaving] = useState(false);
  const goToAll = () => {
    void navigate({ to: "/agents", search: toSettings(undefined) });
  };
  if (agent === undefined) {
    // One that is deleted here is gone from the list before the page is.
    return isLeaving ? null : (
      <Missing says="This agent doesn't exist" actions={[{ name: "All agents", onAct: goToAll }]} />
    );
  }
  return (
    <AgentPlace value={agent}>
      <EditingPlace value={undefined}>
        <Shown
          agent={agent}
          onDelete={() => {
            setIsLeaving(true);
            return remove.mutateAsync(id).then(goToAll);
          }}
        />
      </EditingPlace>
    </AgentPlace>
  );
}

interface ShownProps {
  readonly agent: Agent;
  readonly onDelete: () => Promise<void>;
}

function Shown({ agent, onDelete }: ShownProps) {
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const openSource = useOpenSource();
  const toggle = () => {
    setOnlyChanged(!onlyChanged);
  };
  const isNothing = onlyChanged && Object.keys(agent.settings).length === 0;

  return (
    <AppPage
      title={
        <div className="flex min-w-0 items-center gap-2">
          <SettingsLink
            section="agents"
            className="rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:hidden"
          >
            Agents
          </SettingsLink>
          <span aria-hidden className="text-icon-muted max-md:hidden">
            /
          </span>
          <h1 className="truncate">{agent.name}</h1>
        </div>
      }
      actions={
        <div className="flex items-center gap-1">
          <ChangedButton compact isOn={onlyChanged} onToggle={toggle} />
          <MenuButton
            entries={[
              {
                label: "Delete…",
                icon: Trash2Icon,
                destructive: true,
                onSelect: () => {
                  setIsDeleting(true);
                },
              },
            ]}
            render={
              <Button
                size="icon-sm"
                variant="ghost-muted"
                className="max-md:size-11"
                aria-label={`More for ${agent.name}`}
              />
            }
          >
            <EllipsisIcon />
          </MenuButton>
        </div>
      }
    >
      <PageAroundContext value={AROUND}>
        {!onlyChanged && <AboutAgent agent={agent} />}
        <ChangedContext value={onlyChanged}>
          <SearchedContext value={onlyChanged ? ONLY_CHANGED : undefined}>
            <OpenSource value={openSource}>
              {isNothing ? <NoneFound {...NOTHING_CHANGED} onAct={toggle} /> : <AgentFields />}
            </OpenSource>
          </SearchedContext>
        </ChangedContext>
      </PageAroundContext>
      <DialogPresence>
        {isDeleting ? (
          <ConfirmDialog
            title={`Delete ${agent.name}?`}
            description={DELETES}
            action="Delete"
            onConfirm={onDelete}
            onClose={() => {
              setIsDeleting(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </AppPage>
  );
}
