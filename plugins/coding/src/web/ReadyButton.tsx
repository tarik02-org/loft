import { Button } from "@loft/ui/button";
import { Menu, MenuGroup, MenuItem, MenuPopup, MenuTrigger } from "@loft/ui/menu";
import { Tip } from "@loft/ui/Tip";
import { cn } from "@loft/ui/utils";
import { ChevronDownIcon, GitMergeIcon, GitPullRequestArrowIcon } from "lucide-react";
import { useRef, useState } from "react";

import { useMerge, useRights } from "../client/coding.ts";
import { METHODS, useGuess, useMergesToo, useMethod } from "../client/merging.ts";
import type { MergeMethod, Pull } from "../contract/Forge.ts";
import { useTurn } from "./useDoings.tsx";

/** What a draft has in the place of the merge. Both at once are chosen beside it, and confirmed by it. */
export function ReadyButton({ pull }: { readonly pull: Pull }) {
  const { ref, commit, methods, merging } = pull;
  const { ready, isBusy } = useTurn(pull);
  const { mayManage } = useRights(pull);
  const merge = useMerge();
  const others = useMergesToo(pull);
  const guess = useGuess(pull);
  const [, setMethod] = useMethod(pull);
  const button = useRef<HTMLButtonElement>(null);
  const [armed, setArmed] = useState<MergeMethod>();
  const mayMerge = mayManage && merging !== "conflicts" && methods.length > 0;
  const isGoing = isBusy || merge.isPending;
  const says = armed === undefined ? undefined : [`Marks it as ready, then: ${METHODS[armed]}`, others];
  return (
    <span className="flex shrink-0 items-center">
      <Tip says={says?.filter((line) => line !== undefined).join("\n")} side="bottom">
        <Button
          ref={button}
          size="xs"
          className={cn(mayMerge && "rounded-r-none")}
          isBusy={isGoing}
          onBlur={() => {
            setArmed(undefined);
          }}
          onClick={() => {
            if (armed === undefined) {
              ready();
              return;
            }
            setArmed(undefined);
            merge.mutate({ ref, commit, method: armed, isReady: true }, { failed: "Couldn't merge" });
          }}
        >
          {armed === undefined ? <GitPullRequestArrowIcon /> : <GitMergeIcon />}
          {merge.isPending ? "Merging…" : armed === undefined ? "Ready for review" : "Ready and merge?"}
        </Button>
      </Tip>
      {mayMerge && (
        <Menu>
          <MenuTrigger
            render={<Button size="icon-xs" className="rounded-l-none border-l-primary-foreground/20" />}
            aria-label="Ready and merge"
            disabled={isGoing}
          >
            <ChevronDownIcon />
          </MenuTrigger>
          <MenuPopup align="end" className="max-w-64" finalFocus={button}>
            <MenuGroup heading="Mark as ready, and then">
              {methods.map((one) => (
                <MenuItem
                  key={one}
                  onClick={() => {
                    setMethod(one);
                    setArmed(one);
                  }}
                >
                  <GitMergeIcon />
                  {METHODS[one]}
                </MenuItem>
              ))}
              {guess !== undefined && <p className="px-2 py-1.5 text-xs text-muted-foreground">{guess}</p>}
            </MenuGroup>
          </MenuPopup>
        </Menu>
      )}
    </span>
  );
}
