import {
  describeQueued,
  describeVisits,
  endsSoon,
  isAwake,
  machineState,
  nextOf,
  sizeText,
  waysWith,
} from "@loft/client/equipment/machines";
import type { Sandbox } from "@loft/client/equipment/sandboxes";
import { useVisits } from "@loft/client/queries/environments";
import { VitalsLine } from "@loft/plugin/kit/Vitals";
import { usePlaceEntries } from "@loft/plugin/web/Entries";
import { Button } from "@loft/ui/button";
import { ContextMenu } from "@loft/ui/ContextMenu";
import { copyText } from "@loft/ui/copying";
import { ListRow } from "@loft/ui/ListRow";
import type { RowChoice } from "@loft/ui/ListRow";
import { Tip } from "@loft/ui/Tip";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import { BoxesIcon, CopyIcon, EllipsisIcon, EyeIcon, LayoutTemplateIcon, SquareTerminalIcon } from "lucide-react";
import { useState } from "react";

import { EnvironmentMenu, useOpenSandboxTerminal } from "#/components/environments/EnvironmentMenu.tsx";
import { StateIcon } from "#/components/environments/EnvironmentState.tsx";

const CHANGED = "Its template has changed";

interface SandboxRowProps {
  readonly sandbox: Sandbox;
  readonly choice: RowChoice;
  /** Whether there are several servers, so that each row names its own. */
  readonly namesServer: boolean;
  readonly onOpen: () => void;
  /** As its menu opens, which may lead to a dialog of its own. */
  readonly onMenu: () => void;
}

/** A sandbox in the list of all: whose it is, and below that what it is called itself, where it runs, and what comes next. */
export function SandboxRow({ sandbox, choice, namesServer, onOpen, onMenu }: SandboxRowProps) {
  const { environment, machine, group, title, project, template, server, hasChanged } = sandbox;
  const { id, name } = environment;
  const now = useNow();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const visited = describeVisits(useVisits(), environment);
  const placeEntries = usePlaceEntries();
  const openTerminal = useOpenSandboxTerminal();
  const { word, tone } = machine === undefined ? { word: undefined, tone: undefined } : machineState(machine);
  const isAtRest = tone === "awake" || tone === "asleep";
  const ends = machine !== undefined && endsSoon(machine, now) && "text-warning-foreground";
  // Its heading has the reason of all that are away. When one sleeps nobody can say as long as somebody is in it.
  const next =
    machine === undefined || group === "away" || (visited !== "" && isAwake(machine)) ? "" : nextOf(machine, now);
  const { waiting, refused } = machine === undefined ? { waiting: "", refused: "" } : describeQueued(machine);
  const takes = machine?.takes === undefined ? "" : sizeText(machine.takes);
  const toWake = machine?.toWake === undefined ? "" : `Needs ${sizeText(machine.toWake)} to wake`;
  const why = refused === "" ? (group === "trouble" ? next : "") : refused;
  const detail = [
    project === undefined ? "" : name,
    template === undefined || name.startsWith(template.name) ? "" : template.name,
    namesServer && server !== undefined ? server.name : "",
    machine?.kept === true ? "Kept for good" : "",
    visited,
  ].filter((part) => part !== "");
  return (
    <ContextMenu
      onHold={choice.onHold}
      entries={() => {
        onMenu();
        return [
          machine !== undefined && { label: "Open", icon: EyeIcon, onSelect: onOpen },
          machine !== undefined &&
            waysWith(machine, now).canTerminal && {
              label: "Terminal",
              icon: SquareTerminalIcon,
              ...(!isAwake(machine) && machine.wanted !== "hot" ? { detail: "Wakes it up" } : {}),
              onSelect: () => {
                openTerminal(machine);
              },
            },
          ...placeEntries({ environment }),
          {
            label: "Copy name",
            icon: CopyIcon,
            onSelect: () => {
              copyText(name);
            },
          },
        ];
      }}
      render={<div />}
    >
      <ListRow
        id={id}
        mark={
          machine === undefined ? (
            <BoxesIcon aria-hidden className="size-4" />
          ) : (
            <StateIcon machine={machine} className="size-4" />
          )
        }
        title={title}
        isQuiet={group !== "awake" && group !== "trouble"}
        end={
          <>
            <span className={cn(tone === "trouble" && "text-destructive-foreground")}>
              {waiting !== "" ? waiting : isAtRest ? <span className={cn("max-md:hidden", ends)}>{next}</span> : word}
            </span>
            {takes !== "" && <span className="md:hidden">{takes}</span>}
          </>
        }
        detail={
          <>
            {detail.join(" · ")}
            {isAtRest && waiting === "" && next !== "" && <span className={cn("md:hidden", ends)}> · {next}</span>}
          </>
        }
        detailEnd={
          takes === "" ? undefined : (
            <Tip says={toWake}>
              <span className="max-md:hidden">{takes}</span>
            </Tip>
          )
        }
        note={why === "" ? undefined : why}
        state={tone === "awake" && <VitalsLine of={id} />}
        choice={machine === undefined ? undefined : { ...choice, name }}
        onOpen={machine === undefined ? undefined : onOpen}
        controls={
          <>
            <span className="flex w-3.5 shrink-0">
              {hasChanged && (
                <Tip says={CHANGED}>
                  <LayoutTemplateIcon role="img" aria-label={CHANGED} className="size-3.5 text-icon-muted" />
                </Tip>
              )}
            </span>
            {machine !== undefined && (
              <EnvironmentMenu
                machine={machine}
                open={isMenuOpen}
                onOpenChange={(open) => {
                  setIsMenuOpen(open);
                  if (open) {
                    onMenu();
                  }
                }}
                render={<Button size="icon-xs" variant="ghost-muted" aria-label={`More for ${name}`} />}
              >
                <EllipsisIcon />
              </EnvironmentMenu>
            )}
          </>
        }
      />
    </ContextMenu>
  );
}
