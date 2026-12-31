import { SHOWN_HERE } from "@loft/plugin/client/change";
import { Sheet } from "@loft/ui/Sheet";
import { Button } from "@loft/ui/button";
import { RadioRow, Radios } from "@loft/ui/radios";
import { CircleCheckIcon, CircleIcon, GitMergeIcon, GitPullRequestArrowIcon } from "lucide-react";
import { useState } from "react";

import { useMerge, useRights } from "../client/coding.ts";
import type { MergeMethod, Pull } from "../contract/Forge.ts";
import { METHODS, QUEUED, comesOf, useMergesToo, useMethod } from "../client/merging.ts";
import { isHeldUp, obstaclesOf, wordsOf } from "../client/standing.ts";
import { useTurn } from "./useDoings.tsx";

/** On a phone, how it is merged and what is in the way, from below. It is what one confirms it with. */
export function MergeSheet({ pull }: { readonly pull: Pull }) {
  return pull.state === "draft" ? <ReadySheet pull={pull} /> : <MergingSheet pull={pull} />;
}

/** The same of a draft: it is made ready, and merged at once if one wants that. */
function ReadySheet({ pull }: { readonly pull: Pull }) {
  const { ref, commit, methods, merging } = pull;
  const { ready, isBusy } = useTurn(pull);
  const { mayManage } = useRights(pull);
  const merge = useMerge();
  const others = useMergesToo(pull);
  const [isOpen, setIsOpen] = useState(false);
  const close = () => {
    setIsOpen(false);
  };
  return (
    <>
      <Button
        className="h-11 flex-1 text-base"
        isBusy={isBusy}
        onClick={() => {
          merge.reset();
          setIsOpen(true);
        }}
      >
        <GitPullRequestArrowIcon />
        Ready…
      </Button>
      <Sheet open={isOpen} label="Ready for review" onOpenChange={setIsOpen}>
        <h2 className="px-5 pb-2 text-lg font-semibold">Ready for review</h2>
        <div className="grid gap-2 px-3">
          <Button
            className="h-12 text-base"
            disabled={merge.isPending}
            onClick={() => {
              ready();
              close();
            }}
          >
            <GitPullRequestArrowIcon />
            Ready for review
          </Button>
          {mayManage && merging !== "conflicts" && (
            <>
              {others !== undefined && <p className="px-2 pt-2 text-base">{others}</p>}
              {methods.map((method) => (
                <Button
                  key={method}
                  variant="outline"
                  className="h-12 text-base"
                  disabled={merge.isPending}
                  isBusy={merge.isPending && merge.variables.method === method}
                  onClick={() => {
                    merge.mutate({ ref, commit, method, isReady: true }, { failed: SHOWN_HERE, onSuccess: close });
                  }}
                >
                  <GitMergeIcon />
                  Ready, then {METHODS[method].toLowerCase()}
                </Button>
              ))}
              {merge.error !== null && (
                <p role="alert" className="px-2 text-error-foreground">
                  {merge.error.message}
                </p>
              )}
            </>
          )}
        </div>
      </Sheet>
    </>
  );
}

function MergingSheet({ pull }: { readonly pull: Pull }) {
  const { ref, methods, commit, stack } = pull;
  const { base } = stack ?? pull;
  const merge = useMerge();
  const others = useMergesToo(pull);
  const [method, setMethod] = useMethod(pull);
  const [isOpen, setIsOpen] = useState(false);
  const obstacles = obstaclesOf(pull);
  const isHeld = isHeldUp(pull);
  return (
    <>
      <Button
        // What only speaks against it is said before it is done.
        variant={isHeld ? "outline" : "default"}
        className="h-11 flex-1 text-base"
        onClick={() => {
          merge.reset();
          setIsOpen(true);
        }}
      >
        <GitMergeIcon />
        {merge.data === "queued" ? QUEUED : "Merge…"}
      </Button>
      <Sheet open={isOpen} label={`Merge into ${base}`} onOpenChange={setIsOpen}>
        <h2 className="truncate px-5 pb-2 text-lg font-semibold">Merge into {base}</h2>
        {obstacles.length > 0 && (
          <ul className="space-y-1 px-5 pb-3 text-warning-foreground">
            {obstacles.map((one) => {
              const words = wordsOf(one, pull);
              return <li key={words}>{words}</li>;
            })}
          </ul>
        )}
        {!isHeld && (
          <div className="grid gap-2 px-3">
            {methods.length > 1 && (
              <Radios<MergeMethod> label="How" value={method} onChange={setMethod} className="grid gap-1.5">
                {methods.map((one) => (
                  <RadioRow
                    key={one}
                    id={one}
                    className="flex min-h-14 cursor-pointer items-center gap-3 rounded-(--control-radius) border border-edge px-3 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-accent aria-checked:bg-chosen"
                  >
                    {one === method ? (
                      <CircleCheckIcon aria-hidden className="size-5 shrink-0 text-link" />
                    ) : (
                      <CircleIcon aria-hidden className="size-5 shrink-0 text-faint-foreground" />
                    )}
                    <span className="min-w-0">
                      <span className="block text-base font-medium">{METHODS[one]}</span>
                      <span className="block text-sm text-muted-foreground">{comesOf(pull, one)}</span>
                    </span>
                  </RadioRow>
                ))}
              </Radios>
            )}
            {others !== undefined && <p className="px-2 text-base">{others}</p>}
            {merge.error !== null && (
              <p role="alert" className="px-2 text-error-foreground">
                {merge.error.message}
              </p>
            )}
            <Button
              className="h-12 text-base"
              isBusy={merge.isPending}
              onClick={() => {
                merge.mutate(
                  { ref, method, commit },
                  {
                    failed: SHOWN_HERE,
                    onSuccess: () => {
                      setIsOpen(false);
                    },
                  },
                );
              }}
            >
              <GitMergeIcon />
              {merge.isPending ? "Merging…" : METHODS[method]}
            </Button>
          </div>
        )}
      </Sheet>
    </>
  );
}
