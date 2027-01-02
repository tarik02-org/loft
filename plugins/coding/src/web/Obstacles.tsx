import { useView } from "@loft/plugin/client/view";
import { useMessage } from "@loft/plugin/client/Message";
import { useStart } from "@loft/plugin/client/start";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { Button } from "@loft/ui/button";
import { cn } from "@loft/ui/utils";
import * as Plural from "@loft/utils/Plural";
import * as Schema from "effect/Schema";
import * as Listed from "@loft/utils/Listed";
import {
  CircleCheckIcon,
  CircleDotIcon,
  ClockIcon,
  GitMergeConflictIcon,
  GitPullRequestCreateArrowIcon,
  LockIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { useApproveRuns, useForgeOf, useRights, useWaitingRuns } from "../client/coding.ts";
import { METHODS } from "../client/merging.ts";
import { isOver, nameOf } from "../contract/Forge.ts";
import type { Check, Pull } from "../contract/Forge.ts";
import { CheckRow } from "./CheckRow.tsx";
import { fixConflicts, fixReview } from "../client/fixes.ts";
import { ASKING, obstaclesOf, whoSaid, wordsOf } from "../client/standing.ts";
import type { Obstacle } from "../client/standing.ts";
import { CheckIcon, lookOf, OF_FINGERS } from "./presentation.tsx";
import { useBranchDoing, useUpdating, useWaiting } from "./useDoings.tsx";

const AMBER = "size-3.5 shrink-0 text-warning-foreground";
const IS_DONE = new Set<Check["state"]>(["success", "neutral", "skipped"]);

const ICONS = {
  Running: <CheckIcon state="pending" />,
  Unreviewed: <CircleDotIcon className={AMBER} />,
  Draft: <CircleDotIcon className="size-3.5 shrink-0 text-muted-foreground" />,
  NoWay: <LockIcon className={AMBER} />,
  Blocked: <LockIcon className={AMBER} />,
} as const;

const capital = (text: string) => text.slice(0, 1).toUpperCase() + text.slice(1);

/** What keeps a pull request from being merged, each with what helps, and at the end what is well. */
export function Obstacles({ pull }: { readonly pull: Pull }) {
  const { ref, checks, merging, state, base } = pull;
  const { quote } = useMessage();
  const start = useStart();
  const { forge } = useForgeOf(ref);
  const [areAllShown, setAreAllShown] = useView("checks/all", Schema.Boolean, false);
  const name = nameOf(ref, forge);
  const { mayManage, mayEdit } = useRights(pull);
  const commit = mayManage && !isOver(state) ? pull.commit : undefined;
  const updating = useUpdating(pull);
  const way = updating.ways[0];
  const waiting = useWaiting(pull);
  const branch = useBranchDoing(pull);
  const { data: runs = [] } = useWaitingRuns(
    pull,
    mayManage && !isOver(state) && pull.isFromFork === true && forge?.has?.includes("forkRuns") === true,
  );
  const approve = useApproveRuns();
  const isPast = isOver(state);
  const obstacles = obstaclesOf(pull);
  const stopped = new Set(obstacles.flatMap((one) => (one._tag === "Check" ? [one.check.id] : [])));
  const others = checks.filter(({ id }) => !stopped.has(id));
  const passed = checks.filter(({ state: is }) => IS_DONE.has(is)).length;
  const fans = whoSaid(pull, "approved");

  const rowOf = (obstacle: Obstacle) => {
    switch (obstacle._tag) {
      case "Check":
        return <CheckRow key={obstacle.check.id} of={ref} name={name} check={obstacle.check} commit={commit} />;
      case "Review": {
        const { critics, threads } = obstacle;
        return (
          <Row
            key={obstacle._tag}
            icon={<CircleDotIcon className={AMBER} />}
            onFix={() => {
              start(quote(fixReview(name)));
            }}
          >
            {critics.length > 0 && (
              <>
                <span className="font-medium">{critics.join(", ")}</span> {ASKING}
                {threads > 0 && ", "}
              </>
            )}
            {threads > 0 && Plural.count(threads, "open thread")}
          </Row>
        );
      }
      case "Conflicts":
        return (
          <Row
            key={obstacle._tag}
            icon={<GitMergeConflictIcon className={AMBER} />}
            onFix={() => {
              start(quote(fixConflicts(name, pull)));
            }}
          >
            {wordsOf(obstacle, pull)}
          </Row>
        );
      case "Behind":
        return (
          <Row key={obstacle._tag} icon={<GitPullRequestCreateArrowIcon className={AMBER} />}>
            <span className="flex items-center gap-2">
              <span className="min-w-0 flex-1">{wordsOf(obstacle, pull)}</span>
              {way !== undefined && (mayManage || mayEdit) && (
                <Button
                  size="xs"
                  variant="outline"
                  className={OF_FINGERS}
                  isBusy={updating.isBusy}
                  onClick={() => {
                    updating.by(way);
                  }}
                >
                  {way === "merge" ? `Merge ${base} into it` : `Rebase onto ${base}`}
                </Button>
              )}
            </span>
          </Row>
        );
      case "Running":
      case "Unreviewed":
      case "Draft":
      case "NoWay":
      case "Blocked":
        return (
          <Row key={obstacle._tag} icon={ICONS[obstacle._tag]}>
            {wordsOf(obstacle, pull)}
          </Row>
        );
    }
  };

  const look = lookOf(ref, state);
  const well = [
    ...(passed > 0 ? [`${Plural.count(passed, "check")} passed`] : []),
    ...(merging === "possible" || merging === "blocked" ? ["no conflicts"] : []),
    ...(fans.length > 0 ? [`approved by ${fans.join(", ")}`] : []),
  ].join(", ");
  const summary = isPast
    ? [
        state === "merged" ? `Merged into ${base}` : "Closed without merging",
        ...(checks.length > 0 ? [Plural.count(checks.length, "check")] : []),
      ].join(", ")
    : capital(well);
  // Its host works that out only once somebody asks.
  const isUnknown = summary === "" && others.length === 0;
  return (
    <section
      aria-label={isPast ? look.label : "What is blocking the merge"}
      data-anchor="obstacles"
      className="rounded-lg border border-border text-xs max-md:text-sm"
    >
      <ul className="divide-y divide-border/60">
        {pull.mergesBy !== undefined && !isPast && (
          <li className="flex min-h-9 items-center gap-2 px-3 py-1.5">
            <ClockIcon className="size-3.5 shrink-0 text-merged" />
            <span className="min-w-0 flex-1">
              {METHODS[pull.mergesBy]} once {obstacles.length === 0 ? "it is ready" : "this is out of the way"}
            </span>
            {mayManage && (
              <Button size="xs" variant="outline" className={OF_FINGERS} isBusy={waiting.isBusy} onClick={waiting.stop}>
                Don't merge
              </Button>
            )}
          </li>
        )}
        {runs.length > 0 && (
          <li className="flex min-h-9 items-center gap-2 px-3 py-1.5">
            <CircleDotIcon className={AMBER} />
            <span className="min-w-0 flex-1 wrap-anywhere">
              {Listed.and(runs.map((run) => run.name))} {runs.length === 1 ? "waits" : "wait"} for you, to run the code
              of a fork
            </span>
            <Button
              size="xs"
              variant="outline"
              className={OF_FINGERS}
              isBusy={approve.isPending}
              onClick={() => {
                approve.mutate({ ref, ids: runs.map(({ id }) => id) }, { failed: "Couldn't let them run" });
              }}
            >
              Let {runs.length === 1 ? "it" : "them"} run
            </Button>
          </li>
        )}
        {obstacles.map(rowOf)}
        <li>
          <div className="flex min-h-9 flex-wrap items-center gap-2 px-3 py-1.5">
            {isUnknown ? (
              <CheckIcon state="pending" />
            ) : isPast ? (
              <look.icon className={cn("size-3.5 shrink-0", look.tone)} />
            ) : (
              <CircleCheckIcon className="size-3.5 shrink-0 text-success-foreground" />
            )}
            {others.length > 0 ? (
              <button
                type="button"
                aria-expanded={areAllShown}
                className="flex min-w-32 flex-1 cursor-pointer max-md:min-h-8 items-center gap-1 rounded-sm text-left text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => {
                  setAreAllShown(!areAllShown);
                }}
              >
                <span className="min-w-0 wrap-anywhere select-text">{summary === "" ? "Checks" : summary}</span>
                <FoldChevron isOpen={areAllShown} className="size-3.5 shrink-0" />
              </button>
            ) : (
              <span className="min-w-32 flex-1 wrap-anywhere text-muted-foreground">
                {isUnknown ? "Checking for conflicts" : summary}
              </span>
            )}
            {branch !== undefined && (
              <Button size="xs" variant="outline" className={OF_FINGERS} onClick={branch.run}>
                <branch.icon />
                {branch.label}
              </Button>
            )}
          </div>
          <Fold open={others.length > 0 && areAllShown}>
            <ul className="border-t border-border/60">
              {others.map((check) => (
                <CheckRow key={check.id} of={ref} name={name} check={check} commit={commit} />
              ))}
            </ul>
          </Fold>
        </li>
      </ul>
    </section>
  );
}

interface RowProps {
  readonly icon: ReactNode;
  readonly children: ReactNode;
  readonly onFix?: () => void;
}

const Row = ({ icon, children, onFix }: RowProps) => (
  <li className="flex min-h-9 items-center gap-2 px-3 py-1.5">
    {icon}
    <span className="min-w-0 flex-1 wrap-anywhere">{children}</span>
    {onFix !== undefined && (
      <Button size="xs" variant="outline" className={OF_FINGERS} onClick={onFix}>
        Fix
      </Button>
    )}
  </li>
);
