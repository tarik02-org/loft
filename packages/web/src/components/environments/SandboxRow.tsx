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
import { ShownMark } from "@loft/ui/ShownThing";
import { STEP } from "@loft/ui/stepAlong";
import { Tip } from "@loft/ui/Tip";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import {
  BoxesIcon,
  CircleCheckIcon,
  CircleIcon,
  CopyIcon,
  EllipsisIcon,
  EyeIcon,
  LayoutTemplateIcon,
  SquareTerminalIcon,
} from "lucide-react";
import { useState } from "react";
import type { MouseEvent } from "react";

import { EnvironmentMenu, useOpenSandboxTerminal } from "#/components/environments/EnvironmentMenu.tsx";
import { StateIcon } from "#/components/environments/EnvironmentState.tsx";

const CHANGED = "Its template has changed";

/** Whether it is one of several that something is to be done to. */
export interface RowChoice {
  readonly isChosen: boolean;
  /** Whether any is, so that a press chooses. */
  readonly isChoosing: boolean;
  readonly onTurn: () => void;
  /** With all from the one that was chosen last. */
  readonly onReach: () => void;
  readonly onHold: () => void;
}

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
  const { isChosen, isChoosing, onTurn, onReach, onHold } = choice;
  const choose = ({ shiftKey }: MouseEvent) => {
    if (shiftKey) {
      onReach();
    } else {
      onTurn();
    }
  };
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
      onHold={onHold}
      entries={() => [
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
      ]}
      render={
        <div
          {...STEP}
          data-setting={id}
          data-chosen={isChosen ? "" : undefined}
          className="group/row relative flex items-center gap-2 rounded-(--control-radius) select-none max-sm:flex-wrap md:hover:bg-accent/60 data-chosen:bg-chosen"
        />
      }
    >
      <ShownMark id={id} />
      <button
        type="button"
        disabled={machine === undefined}
        aria-pressed={isChoosing ? isChosen : undefined}
        className="flex min-h-14 min-w-0 flex-1 cursor-pointer gap-2.5 rounded-(--control-radius) px-2 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-accent md:min-h-12 md:py-1.5"
        onClick={(event) => {
          if (isChoosing || event.shiftKey || event.metaKey || event.ctrlKey) {
            choose(event);
          } else {
            onOpen();
          }
        }}
        onKeyDown={(event) => {
          if (event.key === " ") {
            event.preventDefault();
            onTurn();
          }
        }}
      >
        <span
          className={cn(
            "flex h-6 w-4.5 shrink-0 items-center justify-center text-icon-muted md:h-5",
            isChoosing
              ? "invisible"
              : "pointer-fine:group-hover/row:invisible group-has-[[role=checkbox]:focus-visible]/row:invisible",
          )}
        >
          {machine === undefined ? (
            <BoxesIcon aria-hidden className="size-4" />
          ) : (
            <StateIcon machine={machine} className="size-4" />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 leading-6 max-md:text-base md:leading-5">
            <span
              className={cn(
                "min-w-0 flex-1 truncate",
                group === "awake" || group === "trouble" ? "font-medium" : "max-md:text-muted-foreground",
              )}
            >
              {title}
            </span>
            <span
              className={cn(
                "shrink-0 text-faint-foreground max-md:text-sm md:text-xs",
                tone === "trouble" && "text-destructive-foreground",
              )}
            >
              {waiting !== "" ? waiting : isAtRest ? <span className={cn("max-md:hidden", ends)}>{next}</span> : word}
            </span>
            {takes !== "" && (
              <span className="shrink-0 text-sm text-faint-foreground tabular-nums md:hidden">{takes}</span>
            )}
          </span>
          <span className="flex gap-2 text-faint-foreground max-md:text-sm md:text-xs">
            <span className="line-clamp-2 min-w-0 flex-1 md:line-clamp-1">
              {detail.join(" · ")}
              {isAtRest && waiting === "" && next !== "" && <span className={cn("md:hidden", ends)}> · {next}</span>}
            </span>
            {takes !== "" && <span className="shrink-0 tabular-nums max-md:hidden">{takes}</span>}
          </span>
          {why !== "" && <span className="line-clamp-2 text-muted-foreground max-md:text-sm md:text-xs">{why}</span>}
        </span>
      </button>
      {machine !== undefined && (
        <button
          type="button"
          role="checkbox"
          aria-checked={isChosen}
          aria-label={`Select ${name}`}
          className={cn(
            "absolute start-0 top-0 flex h-11 w-9 cursor-pointer items-start justify-center pt-2 outline-none md:pt-1.5",
            !isChoosing &&
              "opacity-0 focus-visible:opacity-100 pointer-coarse:pointer-events-none pointer-fine:group-hover/row:opacity-100",
          )}
          onClick={choose}
        >
          <span className="flex h-6 items-center rounded-full in-focus-visible:ring-2 in-focus-visible:ring-ring md:h-5">
            {isChosen ? (
              <CircleCheckIcon aria-hidden className="size-4.5 text-link max-md:size-5" />
            ) : (
              <CircleIcon aria-hidden className="size-4.5 text-faint-foreground max-md:size-5" />
            )}
          </span>
        </button>
      )}
      {tone === "awake" && (
        <span className="shrink-0 max-sm:order-last max-sm:-mt-2 max-sm:basis-full max-sm:ps-9 max-sm:pb-2">
          <VitalsLine of={id} />
        </span>
      )}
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
    </ContextMenu>
  );
}
