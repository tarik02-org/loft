import { countingIn } from "@loft/client/finding/threadCard";
import type { FactGroup } from "@loft/client/finding/threadCard";
import { useDeaf } from "@loft/client/finding/deaf";
import { Button } from "@loft/ui/button";
import { cn } from "@loft/ui/utils";
import { ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";

import { CountingFacts, FactLines } from "#/components/cards/Facts.tsx";

/** Where the card stands by itself, beside a list. On a phone it is above a menu, with less. */
export interface Unfolding {
  readonly isUnfolded: boolean;
  /** Whether the facts come above the rest, as there is no room below for all of them. */
  readonly isUp: boolean;
  /** Not where nothing in it can be pressed. */
  readonly unfold: ((isUnfolded: boolean) => void) | undefined;
}

/** What is always there, the facts that count, and all of them: by how high these are the place of the card is found. */
export const PARTS = { rest: "data-card-rest", counting: "data-card-counting", facts: "data-card-facts" } as const;

interface CardFrameProps {
  /** Another one whenever something else is there to be pressed. */
  readonly state: string;
  readonly counts: Parameters<typeof countingIn>[0];
  readonly groups: ReadonlyArray<FactGroup>;
  /** Its first line, at whose end the buttons are. */
  readonly head: ReactNode;
  readonly tools?: ReactNode;
  readonly unfolding: Unfolding | undefined;
  readonly children?: ReactNode;
}

const Folding = ({ isOpen, children }: { readonly isOpen: boolean; readonly children: ReactNode }) => (
  <div
    inert={!isOpen}
    className={cn(
      "grid transition-[grid-template-rows,opacity] duration-150 motion-reduce:transition-none",
      isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr] opacity-0",
    )}
  >
    <div className="min-h-0 overflow-hidden">{children}</div>
  </div>
);

/**
 * What the cards of threads and projects have in common: what is to be done, what counts, and all facts. These come in
 * the place of the few that count, so what is above them never moves.
 */
export function CardFrame({ state, counts, groups, head, tools, unfolding, children }: CardFrameProps) {
  const deaf = useDeaf(state);
  const { isUnfolded = false, isUp = false, unfold } = unfolding ?? {};
  const counting = countingIn(counts, groups);
  const hasFacts = groups.some(({ ids, facts }) => (facts ?? ids).length > 0);
  const border = isUp ? "border-b" : "border-t";
  return (
    <div
      className={cn("flex flex-col text-[0.8125rem] leading-[1.45]", isUp && "flex-col-reverse")}
      onClickCapture={(event) => {
        if (deaf.takes()) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      <div {...{ [PARTS.rest]: "" }} className="py-2">
        <div className="flex items-start gap-1.5 ps-3 pe-1.5">
          <div className="flex min-h-6 min-w-0 flex-1 flex-col justify-center">{head}</div>
          {unfold !== undefined && (
            <div className="flex shrink-0">
              {hasFacts && (
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label="All facts"
                  aria-expanded={isUnfolded}
                  title="All facts (Space)"
                  onClick={() => {
                    unfold(!isUnfolded);
                  }}
                >
                  <ChevronDownIcon className={cn("transition-[rotate]", isUnfolded !== isUp && "rotate-180")} />
                </Button>
              )}
              {tools}
            </div>
          )}
        </div>
        {children}
      </div>
      {hasFacts && (
        <div className="flex flex-col">
          <Folding isOpen={!isUnfolded}>
            <div {...{ [PARTS.counting]: "" }} className={cn("border-edge px-3 py-1", border)}>
              <CountingFacts facts={counting} />
            </div>
          </Folding>
          {unfolding !== undefined && (
            <Folding isOpen={isUnfolded}>
              <div {...{ [PARTS.facts]: "" }} className={cn("border-edge", border)}>
                <FactLines groups={groups} />
              </div>
            </Folding>
          )}
        </div>
      )}
    </div>
  );
}
