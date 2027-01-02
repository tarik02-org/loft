import { Tip } from "@loft/ui/Tip";
import { Button } from "@loft/ui/button";
import { Menu, MenuGroup, MenuItem, MenuPopup, MenuTrigger } from "@loft/ui/menu";
import { Popover, PopoverPopup } from "@loft/ui/popover";
import { cn } from "@loft/ui/utils";
import { ChevronDownIcon, GitMergeIcon } from "lucide-react";
import { useRef, useState } from "react";

import { useMerge } from "../client/coding.ts";
import { METHODS, QUEUED, useGuess, useMergesToo, useMethod } from "../client/merging.ts";
import type { Pull } from "../contract/Forge.ts";
import { isHeldUp, obstaclesOf, wordsOf } from "../client/standing.ts";

interface MergeButtonProps {
  readonly pull: Pull;
  /** Leads to what is in the way. */
  readonly onHeldUp: () => void;
}

/**
 * Merges, once it was clicked twice. What is in the way is said in its tip; if the host would refuse, it leads there. It
 * is in the bar, and only its sign where the title needs the room.
 */
export function MergeButton({ pull, onHeldUp }: MergeButtonProps) {
  const { ref, methods, commit } = pull;
  const merge = useMerge();
  const others = useMergesToo(pull);
  const guess = useGuess(pull);
  const button = useRef<HTMLButtonElement>(null);
  const [method, setMethod] = useMethod(pull);
  const [isArmed, setIsArmed] = useState(false);
  const obstacles = obstaclesOf(pull);
  const heldUp = isHeldUp(pull);
  const variant = obstacles.length === 0 ? "default" : "outline";
  const label = METHODS[method];
  const isQueued = merge.data === "queued";
  const ways = methods.map((one) => (
    <MenuItem
      key={one}
      onClick={() => {
        setMethod(one);
      }}
    >
      {METHODS[one]}
    </MenuItem>
  ));
  const more = isArmed ? [...(others === undefined ? [] : [others]), "confirm"] : isQueued ? [QUEUED] : [];
  return (
    <span className="flex shrink-0 items-center">
      <Tip
        says={[label, ...obstacles.map((one) => wordsOf(one, pull)), ...(guess === undefined ? [] : [guess])].join(
          "\n",
        )}
        side="bottom"
      >
        <Button
          ref={button}
          size="xs"
          variant={variant}
          className={cn(methods.length > 1 && "rounded-r-none")}
          aria-label={[label, ...more].join(", ")}
          aria-disabled={heldUp}
          isBusy={merge.isPending}
          onBlur={() => {
            setIsArmed(false);
          }}
          onClick={() => {
            if (heldUp) {
              onHeldUp();
              return;
            }
            setIsArmed(!isArmed);
            if (isArmed) {
              merge.mutate({ ref, method, commit }, { failed: "Couldn't merge" });
            }
          }}
        >
          <GitMergeIcon />
          {merge.isPending ? (
            "Merging…"
          ) : isArmed ? (
            "Confirm?"
          ) : isQueued ? (
            QUEUED
          ) : (
            <span className="hidden @min-[44rem]/bar:inline">{label}</span>
          )}
        </Button>
      </Tip>
      {others !== undefined && (
        <Popover open={isArmed}>
          <PopoverPopup
            anchor={button}
            align="end"
            padding="compact"
            // The button has the focus until it is confirmed.
            initialFocus={false}
            finalFocus={false}
            aria-label="What else will be merged"
            className="text-xs"
          >
            {others}
          </PopoverPopup>
        </Popover>
      )}
      {methods.length > 1 && (
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="icon-xs"
                variant={variant}
                className={cn(
                  "rounded-l-none",
                  variant === "default" ? "border-l-primary-foreground/20" : "border-l-0",
                )}
              />
            }
            aria-label="Choose how to merge"
          >
            <ChevronDownIcon />
          </MenuTrigger>
          <MenuPopup align="end" className="max-w-64">
            {guess === undefined ? ways : <MenuGroup heading={guess}>{ways}</MenuGroup>}
          </MenuPopup>
        </Menu>
      )}
    </span>
  );
}
