import { useOffers } from "@loft/plugin/client/Command";
import { useStart } from "@loft/plugin/client/start";
import { orTell, tell } from "@loft/plugin/client/tell";
import { useTabs } from "@loft/plugin/client/Tabs";
import { MenuItem } from "@loft/ui/menu";
import * as Listed from "@loft/utils/Listed";
import * as Effect from "effect/Effect";
import { Fragment } from "react";
import {
  CircleCheckIcon,
  CircleDotIcon,
  ClockIcon,
  ExternalLinkIcon,
  GitBranchIcon,
  GitMergeIcon,
  GitPullRequestArrowIcon,
  GitPullRequestClosedIcon,
  GitPullRequestCreateArrowIcon,
  GitPullRequestDraftIcon,
  MessageSquareDiffIcon,
  PencilIcon,
  RotateCcwIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import {
  useDeleteBranch,
  useForgeOf,
  useHeadBranch,
  useMergeLater,
  useRerun,
  useRestoreBranch,
  useRevert,
  useRights,
  useTerms,
  useUpdate,
  useUpdateBranch,
} from "../client/coding.ts";
import { DO } from "../client/commands.ts";
import type { DoingId } from "../client/commands.ts";
import { useMethod } from "../client/merging.ts";
import { obstaclesOf } from "../client/standing.ts";
import { ITEM } from "../client/tabs.ts";
import { AccountId, hasFailed, isOver, isPull, shortNameOf } from "../contract/Forge.ts";
import type { Issue, ItemChange, MergeMethod, Pull, PullTerms, UpdateWay } from "../contract/Forge.ts";

/** Something that can be done now with a pull request or an issue as a whole. */
export interface Doing {
  readonly id: DoingId;
  readonly label: string;
  readonly icon: LucideIcon;
  /** What else it does, that one has to know before. */
  readonly detail?: string;
  readonly run: () => void;
}
/** One that its host would refuse. */
export interface NotNow extends Omit<Doing, "detail" | "run"> {
  /** Why it would. */
  readonly detail: string;
  readonly run?: undefined;
  /** What changes that, and the page of the host where it is done. */
  readonly remedy?: { readonly label: string; readonly url: string };
}

/** Whether the branch of one that is over is there, with what makes it otherwise; nothing while that is not known. */
export function useBranchDoing(pull: Pull | undefined): Doing | undefined {
  const { mayManage } = useRights(pull ?? NOBODYS);
  const isWanted = pull !== undefined && isOver(pull.state) && pull.isFromFork !== true && mayManage;
  const { data } = useHeadBranch(pull ?? NOBODYS, isWanted);
  const remove = useDeleteBranch();
  const restore = useRestoreBranch();
  const start = useStart();
  if (!isWanted || data === undefined || (data.commit !== null && data.commit !== pull.commit)) {
    return undefined;
  }
  const { accountId, repository } = pull.ref;
  const branch = { accountId, repository, name: pull.head, commit: pull.commit };
  const { head } = pull;
  const undone = `Couldn't undo it for ${head}`;
  return data.commit === null
    ? {
        id: "restoreBranch",
        label: "Restore branch",
        icon: GitBranchIcon,
        run: () => {
          const undo = remove.run(branch).pipe(orTell(undone));
          start(
            restore
              .run(branch)
              .pipe(
                tell({ says: `Restored ${head}`, action: { name: "Undo", run: undo } }),
                orTell(`Couldn't restore ${head}`),
              ),
          );
        },
      }
    : {
        id: "deleteBranch",
        label: "Delete branch",
        icon: Trash2Icon,
        run: () => {
          const undo = restore.run(branch).pipe(orTell(undone));
          start(
            remove
              .run(branch)
              .pipe(
                tell({ says: `Deleted ${head}`, action: { name: "Undo", run: undo } }),
                orTell(`Couldn't delete ${head}`),
              ),
          );
        },
      };
}
const NOBODYS: Pick<Pull, "ref" | "author" | "head"> = {
  ref: { accountId: AccountId.make(""), repository: "-", kind: "pull", number: 0 },
  author: null,
  head: "",
};

/** Brings the commits of the base into the branch. */
export function useUpdating({ ref, base, commit }: Pick<Pull, "ref" | "base" | "commit">) {
  const { forge } = useForgeOf(ref);
  const update = useUpdateBranch();
  const start = useStart();
  return {
    ways: forge?.updatesBy ?? [],
    isBusy: update.isPending,
    by: (way: UpdateWay) => {
      start(
        update
          .run({ ref, way, commit })
          .pipe(
            tell(way === "rebase" ? `Rebased onto ${base}` : `Merged ${base} into it`),
            orTell(way === "rebase" ? `Couldn't rebase onto ${base}` : `Couldn't merge ${base} into it`),
          ),
      );
    },
  };
}

/** Has its host merge it once nothing is in the way, or takes that back. */
export function useWaiting({ ref, commit, mergesBy }: Pick<Pull, "ref" | "commit" | "mergesBy">) {
  const change = useMergeLater();
  const start = useStart();
  const wait = (method: MergeMethod) => change.run({ ref, how: { method, commit } });
  const stop = change.run({ ref, how: null });
  return {
    isBusy: change.isPending,
    begin: (method: MergeMethod) => {
      start(
        wait(method).pipe(
          tell({
            says: "Merges when it is ready",
            action: { name: "Undo", run: stop.pipe(orTell("Couldn't undo it")) },
          }),
          orTell("Couldn't have it merged automatically"),
        ),
      );
    },
    stop: () => {
      start(
        stop.pipe(
          tell({
            says: "No longer merges automatically",
            ...(mergesBy === undefined
              ? {}
              : { action: { name: "Undo", run: wait(mergesBy).pipe(orTell("Couldn't undo it")) } }),
          }),
          orTell("Couldn't stop it from being merged"),
        ),
      );
    },
  };
}

/** Makes a draft ready, or closes something, and offers to take that back. */
export function useTurn(item: Pull | Issue) {
  const { ref } = item;
  const { forge } = useForgeOf(ref);
  const update = useUpdate();
  const start = useStart();
  const name = shortNameOf(ref, forge);
  const was = isPull(item) ? { was: { commit: item.commit } } : {};
  const turn = (change: ItemChange, back: ItemChange, { says, failed }: Record<"says" | "failed", string>) => {
    const undo = update.run({ ref, change: back }).pipe(orTell(`Couldn't undo it for ${name}`));
    start(
      update.run({ ref, change, ...was }).pipe(tell({ says, action: { name: "Undo", run: undo } }), orTell(failed)),
    );
  };
  return {
    isBusy: update.isPending,
    ready: () => {
      turn(
        { isDraft: false },
        { isDraft: true },
        {
          says: `${name} is ready for review`,
          failed: `Couldn't mark ${name} as ready`,
        },
      );
    },
    draft: () => {
      turn(
        { isDraft: true },
        { isDraft: false },
        {
          says: `${name} is a draft again`,
          failed: `Couldn't convert ${name} to a draft`,
        },
      );
    },
    close: () => {
      turn({ state: "closed" }, { state: "open" }, { says: `Closed ${name}`, failed: `Couldn't close ${name}` });
    },
    reopen: () => {
      turn({ state: "open" }, { state: "closed" }, { says: `Reopened ${name}`, failed: `Couldn't reopen ${name}` });
    },
  };
}

const WAIT = { id: "wait", label: "Merge when ready", icon: ClockIcon } as const;

/** Why its host would not merge it later, and where that is changed. */
function whyNotLater(
  terms: Exclude<PullTerms, { _tag: "CanWait" }>,
  base: string,
  host = "Its host",
): Pick<NotNow, "detail" | "remedy"> {
  switch (terms._tag) {
    case "TurnedOff":
      return {
        detail: "The repository doesn't allow it",
        ...(terms.settings === undefined
          ? {}
          : { remedy: { label: `Allow it in the settings on ${host}`, url: terms.settings } }),
      };
    case "NothingMissing":
      return {
        detail: `Nothing that ${base} requires is missing`,
        ...(terms.settings === undefined
          ? {}
          : { remedy: { label: `Change what it requires on ${host}`, url: terms.settings } }),
      };
    case "NotNow":
      return { detail: `${host} doesn't allow it now` };
  }
}

interface DoingsOptions {
  readonly shown: boolean;
  readonly onEdit: () => void;
  /** An issue has no review. */
  readonly onReview?: () => void;
}

/** What can be done with it, by what its host has and the account may do: for its menu, and the list of commands. */
export function useDoings(
  item: Pull | Issue,
  { shown, onEdit, onReview }: DoingsOptions,
): ReadonlyArray<Doing | NotNow> {
  const { ref, state } = item;
  const { forge } = useForgeOf(ref);
  const { mayEdit, mayManage } = useRights(item);
  const { ready, draft, close, reopen } = useTurn(item);
  const rerun = useRerun();
  const revert = useRevert();
  const start = useStart();
  const tabs = useTabs();
  const pull = isPull(item) ? item : undefined;
  const updating = useUpdating(pull ?? { ref, base: "", commit: "" });
  const waiting = useWaiting(pull ?? { ref, commit: "" });
  const [method] = useMethod(pull ?? { methods: [] });
  const branch = useBranchDoing(shown ? pull : undefined);
  const mayUpdate = pull !== undefined && !isOver(state) && (mayManage || mayEdit) && pull.merging !== "conflicts";
  const isHeld = pull !== undefined && obstaclesOf(pull).length > 0;
  // Without anything in the way it can be merged now, and nobody needs to know.
  const mayWait = isHeld && state === "open" && mayManage && pull.methods.length > 0 && pull.mergesBy === undefined;
  const terms = useTerms(pull ?? { ref, commit: "", merging: "unknown" }, shown && mayWait);
  const isOpen = state === "open" || state === "draft";
  const kind = pull === undefined ? "issue" : (forge?.pull?.name ?? "pull request");
  // One that goes through a workflow is closed by its status.
  const hasState = pull !== undefined || forge?.can.includes("tracker") === false;
  const failed = pull?.checks.filter((check) => hasFailed(check) && check.canRunAgain === true) ?? [];
  const all: ReadonlyArray<Doing | NotNow | false> = [
    mayEdit && { id: "edit", label: "Edit title and description", icon: PencilIcon, run: onEdit },
    onReview !== undefined &&
      isOpen &&
      forge?.reviews !== undefined && { id: "review", label: "Review…", icon: MessageSquareDiffIcon, run: onReview },
    pull !== undefined &&
      isOpen &&
      mayManage &&
      failed.length > 0 && {
        id: "rerun",
        label: "Run failed checks again",
        icon: RotateCcwIcon,
        run: () => {
          start(
            rerun.run({ ref, commit: pull.commit }).pipe(
              tell((names) => `Running again: ${Listed.and(names)}`),
              orTell("Couldn't run the checks again"),
            ),
          );
        },
      },
    mayUpdate &&
      updating.ways.includes("merge") && {
        id: "mergeBase",
        label: `Merge ${pull.base} into the branch`,
        icon: GitMergeIcon,
        run: () => {
          updating.by("merge");
        },
      },
    mayUpdate &&
      updating.ways.includes("rebase") && {
        id: "rebase",
        label: `Rebase the branch onto ${pull.base}`,
        detail: "Replaces its commits",
        icon: GitPullRequestCreateArrowIcon,
        run: () => {
          updating.by("rebase");
        },
      },
    mayWait &&
      (terms.data !== undefined || terms.error !== null) && {
        ...WAIT,
        ...(terms.data === undefined
          ? { detail: terms.error.message }
          : terms.data._tag === "CanWait"
            ? {
                run: () => {
                  waiting.begin(method);
                },
              }
            : whyNotLater(terms.data, pull.base, forge?.name)),
      },
    pull?.mergesBy !== undefined &&
      !isOver(state) &&
      mayManage && { id: "dontWait", label: "Don't merge automatically", icon: ClockIcon, run: waiting.stop },
    pull !== undefined &&
      state === "merged" &&
      mayManage && {
        id: "revert",
        label: "Open a pull request to revert it",
        icon: Undo2Icon,
        run: () => {
          start(
            revert.run(ref).pipe(
              Effect.flatMap((made) => tabs.open(ITEM.at(made))),
              orTell(`Couldn't revert ${shortNameOf(ref, forge)}`),
            ),
          );
        },
      },
    branch ?? false,
    mayEdit &&
      state === "draft" && { id: "ready", label: "Ready for review", icon: GitPullRequestArrowIcon, run: ready },
    pull !== undefined &&
      mayEdit &&
      state === "open" && { id: "draft", label: "Convert to draft", icon: GitPullRequestDraftIcon, run: draft },
    mayEdit &&
      hasState &&
      isOpen && {
        id: "close",
        label: `Close ${kind}`,
        icon: pull === undefined ? CircleCheckIcon : GitPullRequestClosedIcon,
        run: close,
      },
    mayEdit &&
      hasState &&
      state === "closed" && {
        id: "reopen",
        label: `Reopen ${kind}`,
        icon: pull === undefined ? CircleDotIcon : GitPullRequestArrowIcon,
        run: reopen,
      },
  ];
  const doings = all.filter((one) => one !== false);
  useOffers(
    Object.fromEntries(shown ? doings.flatMap(({ id, run }) => (run === undefined ? [] : [[DO[id].id, run]])) : []),
  );
  return doings;
}

export const DoingRows = ({ doings }: { readonly doings: ReadonlyArray<Doing | NotNow> }) =>
  doings.map((doing) => {
    const { id, label, detail, icon: Icon, run } = doing;
    const remedy = doing.run === undefined ? doing.remedy : undefined;
    return (
      <Fragment key={id}>
        <MenuItem disabled={run === undefined} onClick={run}>
          <Icon />
          <span className="min-w-0">
            {label}
            {detail !== undefined && <span className="block text-xs text-muted-foreground">{detail}</span>}
          </span>
        </MenuItem>
        {remedy !== undefined && (
          <MenuItem
            onClick={() => {
              window.open(remedy.url, "_blank", "noopener,noreferrer");
            }}
          >
            <ExternalLinkIcon />
            {remedy.label}
          </MenuItem>
        )}
      </Fragment>
    );
  });
