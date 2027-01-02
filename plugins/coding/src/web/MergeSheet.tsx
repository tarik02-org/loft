import { SHOWN_HERE } from "@loft/plugin/client/change";
import { Sheet } from "@loft/ui/Sheet";
import { Button } from "@loft/ui/button";
import { RadioRow, Radios } from "@loft/ui/radios";
import { CircleCheckIcon, CircleIcon, GitMergeIcon, GitPullRequestArrowIcon } from "lucide-react";
import { useState } from "react";

import { useForgeOf, useMerge, usePull, useRights } from "../client/coding.ts";
import {
  METHODS,
  QUEUED,
  comesOf,
  mergeConfirmLabel,
  mergeSheetHeading,
  mergeTriggerLabel,
  stackTotalOf,
  useGuess,
  useMergesToo,
  useMethod,
} from "../client/merging.ts";
import { isHeldUp, obstaclesOf, wordsOf } from "../client/standing.ts";
import { isOver, shortNameOf } from "../contract/Forge.ts";
import type { ItemRef, MergeMethod, MergeOutcome, Pull } from "../contract/Forge.ts";
import { useTurn } from "./useDoings.tsx";

const SHEET_CLASS = "sm:max-w-lg sm:rounded-t-xl sm:border-x";

/** On a phone, how it is merged and what is in the way, from below. It is what one confirms it with. */
export function MergeSheet({ pull }: { readonly pull: Pull }) {
  return pull.state === "draft" ? <ReadySheet pull={pull} /> : <MergingSheet pull={pull} />;
}

interface SheetBodyProps {
  readonly pull: Pull;
  readonly merge: ReturnType<typeof useMerge>;
  readonly subtitle?: string | undefined;
  readonly isRefreshing?: boolean | undefined;
  readonly onMerged?: ((outcome: MergeOutcome) => void) | undefined;
  readonly onClose: () => void;
}

function ReadySheetBody({ pull, merge, subtitle, isRefreshing = false, onMerged, onClose }: SheetBodyProps) {
  const { ref, commit, methods, merging } = pull;
  const { ready } = useTurn(pull);
  const { mayManage } = useRights(pull);
  const others = useMergesToo(pull);
  const guess = useGuess(pull);
  const total = stackTotalOf(pull);

  return (
    <>
      <h2 className="px-5 pb-2 text-lg font-semibold">Ready for review</h2>
      {subtitle !== undefined && <p className="truncate px-5 pb-2 text-sm text-muted-foreground">{subtitle}</p>}
      <div className="grid gap-2 px-3">
        <Button
          className="h-12 text-base"
          disabled={merge.isPending || isRefreshing}
          onClick={() => {
            ready();
            onClose();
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
                disabled={merge.isPending || isRefreshing}
                isBusy={merge.isPending && merge.variables.method === method}
                onClick={() => {
                  merge.mutate(
                    { ref, commit, method, isReady: true },
                    {
                      failed: SHOWN_HERE,
                      onSuccess: (outcome) => {
                        onMerged?.(outcome);
                        onClose();
                      },
                    },
                  );
                }}
              >
                <GitMergeIcon />
                Ready, then {METHODS[method].toLowerCase()}
                {total === undefined ? "" : ` stack (${total})`}
              </Button>
            ))}
            {guess !== undefined && <p className="px-2 text-sm text-muted-foreground">{guess}</p>}
            {merge.error !== null && (
              <p role="alert" className="px-2 text-error-foreground">
                {merge.error.message}
              </p>
            )}
          </>
        )}
      </div>
    </>
  );
}

/** The same of a draft: it is made ready, and merged at once if one wants that. */
function ReadySheet({ pull }: { readonly pull: Pull }) {
  const { isBusy } = useTurn(pull);
  const merge = useMerge();
  const [isOpen, setIsOpen] = useState(false);

  const handleOpenChange = (next: boolean) => {
    if (!next && merge.isPending) {
      return;
    }
    setIsOpen(next);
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
      <Sheet open={isOpen} label="Ready for review" className={SHEET_CLASS} onOpenChange={handleOpenChange}>
        <ReadySheetBody
          pull={pull}
          merge={merge}
          onClose={() => {
            setIsOpen(false);
          }}
        />
      </Sheet>
    </>
  );
}

function MergingSheetBody({ pull, merge, subtitle, isRefreshing = false, onMerged, onClose }: SheetBodyProps) {
  const { ref, methods, commit } = pull;
  const others = useMergesToo(pull);
  const guess = useGuess(pull);
  const [method, setMethod] = useMethod(pull);
  const obstacles = obstaclesOf(pull);
  const isHeld = isHeldUp(pull);
  const heading = mergeSheetHeading(pull);

  return (
    <>
      <h2 className="truncate px-5 pb-2 text-lg font-semibold">{heading}</h2>
      {subtitle !== undefined && <p className="truncate px-5 pb-2 text-sm text-muted-foreground">{subtitle}</p>}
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
          {guess !== undefined && <p className="px-2 text-sm text-muted-foreground">{guess}</p>}
          {others !== undefined && <p className="px-2 text-base">{others}</p>}
          {merge.error !== null && (
            <p role="alert" className="px-2 text-error-foreground">
              {merge.error.message}
            </p>
          )}
          <Button
            className="h-12 text-base"
            disabled={isRefreshing}
            isBusy={merge.isPending}
            onClick={() => {
              merge.mutate(
                { ref, method, commit },
                {
                  failed: SHOWN_HERE,
                  onSuccess: (outcome) => {
                    onMerged?.(outcome);
                    onClose();
                  },
                },
              );
            }}
          >
            <GitMergeIcon />
            {merge.isPending ? "Merging…" : mergeConfirmLabel(pull, method)}
          </Button>
        </div>
      )}
    </>
  );
}

function MergingSheet({ pull }: { readonly pull: Pull }) {
  const merge = useMerge();
  const [isOpen, setIsOpen] = useState(false);
  const isHeld = isHeldUp(pull);
  const heading = mergeSheetHeading(pull);

  const handleOpenChange = (next: boolean) => {
    if (!next && merge.isPending) {
      return;
    }
    setIsOpen(next);
  };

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
        {merge.data === "queued" ? QUEUED : mergeTriggerLabel(pull)}
      </Button>
      <Sheet open={isOpen} label={heading} className={SHEET_CLASS} onOpenChange={handleOpenChange}>
        <MergingSheetBody
          pull={pull}
          merge={merge}
          onClose={() => {
            setIsOpen(false);
          }}
        />
      </Sheet>
    </>
  );
}

interface StackMergeSheetProps {
  /** The pull request currently being viewed. */
  readonly from: ItemRef;
  /** The topmost open pull request of the stack. */
  readonly target: ItemRef;
  readonly base: string;
  readonly count: number;
  readonly open: boolean;
  readonly onMerged?: ((outcome: MergeOutcome) => void) | undefined;
  readonly onOpenChange: (open: boolean) => void;
}

/** Opens the merge sheet for the topmost open pull request of a stack, loading its details first. */
export function StackMergeSheet({ from, target, base, count, open, onMerged, onOpenChange }: StackMergeSheetProps) {
  const { data: pull, error, isFetching, refetch } = usePull(target, open);
  const { forge } = useForgeOf(target);
  const merge = useMerge();

  const fallbackHeading = `Merge stack (${count}) into ${base}`;
  const label =
    error !== null || pull === undefined
      ? fallbackHeading
      : pull.state === "draft"
        ? "Ready for review"
        : mergeSheetHeading(pull);
  const subtitle =
    pull !== undefined && pull.ref.number !== from.number
      ? `${shortNameOf(pull.ref, forge)} · ${pull.title}`
      : undefined;

  const handleOpenChange = (next: boolean) => {
    if (!next && merge.isPending) {
      return;
    }
    if (!next && merge.error !== null) {
      merge.reset();
    }
    onOpenChange(next);
  };

  const close = () => {
    onOpenChange(false);
  };

  return (
    <Sheet open={open} label={label} className={SHEET_CLASS} onOpenChange={handleOpenChange}>
      {error !== null ? (
        <>
          <h2 className="truncate px-5 pb-2 text-lg font-semibold">{fallbackHeading}</h2>
          <div className="grid gap-3 px-5 pb-3">
            <p role="alert" className="text-sm text-error-foreground">
              {error.message}
            </p>
            <Button
              variant="outline"
              className="h-11 text-base"
              isBusy={isFetching}
              onClick={() => {
                void refetch();
              }}
            >
              Try again
            </Button>
          </div>
        </>
      ) : pull === undefined ? (
        <>
          <h2 className="truncate px-5 pb-2 text-lg font-semibold">{fallbackHeading}</h2>
          <p className="px-5 pb-3 text-sm text-muted-foreground">Loading…</p>
        </>
      ) : isOver(pull.state) ? (
        <>
          <h2 className="truncate px-5 pb-2 text-lg font-semibold">{fallbackHeading}</h2>
          <p className="px-5 pb-3 text-sm text-muted-foreground">
            {shortNameOf(pull.ref, forge)} is already {pull.state}.
          </p>
        </>
      ) : pull.state === "draft" ? (
        <ReadySheetBody
          pull={pull}
          merge={merge}
          subtitle={subtitle}
          isRefreshing={isFetching}
          onMerged={onMerged}
          onClose={close}
        />
      ) : (
        <MergingSheetBody
          pull={pull}
          merge={merge}
          subtitle={subtitle}
          isRefreshing={isFetching}
          onMerged={onMerged}
          onClose={close}
        />
      )}
    </Sheet>
  );
}
