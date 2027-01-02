import { Tip } from "@loft/ui/Tip";
import { Badge } from "@loft/ui/badge";
import { Spinner } from "@loft/ui/spinner";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import * as Elapsed from "@loft/utils/Elapsed";
import * as Iso from "@loft/utils/Iso";
import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotIcon,
  CircleSlashIcon,
  CircleXIcon,
  GitCommitHorizontalIcon,
  GitMergeIcon,
  GitPullRequestArrowIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  MessageCircleIcon,
  OctagonXIcon,
} from "lucide-react";
import { useState } from "react";
import type { CSSProperties, ComponentType, ReactNode } from "react";

import type { CheckState, Checked, Forge, ItemRef, Label, Person, PullState, Status } from "../contract/Forge.ts";
import type { Verdict } from "../client/reviews.ts";
import { CHECKED_WORDS, CHECK_WORDS, VERDICT_WORDS, loginOf, stateWord } from "../client/words.ts";

type Icon = ComponentType<{ readonly className?: string; readonly "aria-label"?: string }>;
interface Sign {
  readonly icon: Icon;
  readonly tone: string;
}
interface Look extends Sign {
  readonly label: string;
}

const GREEN = "text-success-foreground";
const AMBER = "text-warning-foreground";
const QUIET = "text-faint-foreground";

const PULL_SIGNS: Readonly<Record<PullState, Sign>> = {
  open: { icon: GitPullRequestArrowIcon, tone: GREEN },
  draft: { icon: GitPullRequestDraftIcon, tone: "text-muted-foreground" },
  closed: { icon: GitPullRequestClosedIcon, tone: "text-destructive-foreground" },
  merged: { icon: GitMergeIcon, tone: "text-merged" },
};
const ISSUE_SIGNS: Readonly<Record<"open" | "closed", Sign>> = {
  open: { icon: CircleDotIcon, tone: GREEN },
  closed: { icon: CircleCheckIcon, tone: "text-merged" },
};
export const COMMIT_LOOK: Look = {
  label: "Commit",
  icon: GitCommitHorizontalIcon,
  tone: "text-muted-foreground",
};
const issueSign = (isOpen: boolean) => ISSUE_SIGNS[isOpen ? "open" : "closed"];
export const lookOf = (ref: Pick<ItemRef, "kind">, state: PullState, status?: Status): Look => ({
  ...(ref.kind === "pull"
    ? PULL_SIGNS[state]
    : issueSign(status === undefined ? state === "open" : status.stage !== "done")),
  label: stateWord(ref, state, status),
});
export const statusLook = ({ name, stage }: Status): Look => ({ ...issueSign(stage !== "done"), label: name });

export const StateIcon = ({ look, className }: { readonly look: Look; readonly className?: string }) => (
  <Tip says={look.label}>
    <span className="inline-flex shrink-0">
      <look.icon className={cn("size-4 shrink-0", look.tone, className)} />
      <span className="sr-only">{look.label}</span>
    </span>
  </Tip>
);

const marks = new Map<string, ComponentType>();
/** The same as a component of its own, one for each look, so that nothing is drawn anew. */
export function stateMark({ kind }: Pick<ItemRef, "kind">, look: Look): ComponentType {
  const key = `${kind} ${look.tone} ${look.label}`;
  const known = marks.get(key);
  if (known !== undefined) {
    return known;
  }
  const made = () => <StateIcon look={look} />;
  marks.set(key, made);
  return made;
}

/** A class would size only what turns, and not the glyph in it. */
const RunningIcon: Icon = (props) => <Spinner size="sm" {...props} />;

const CHECK_LOOKS: Readonly<Record<CheckState, Look>> = {
  pending: { label: CHECK_WORDS.pending, icon: RunningIcon, tone: "text-warning-foreground" },
  waiting: { label: CHECK_WORDS.waiting, icon: CircleDotIcon, tone: AMBER },
  success: { label: CHECK_WORDS.success, icon: CircleCheckIcon, tone: GREEN },
  failure: { label: CHECK_WORDS.failure, icon: CircleXIcon, tone: "text-destructive" },
  cancelled: { label: CHECK_WORDS.cancelled, icon: OctagonXIcon, tone: QUIET },
  skipped: { label: CHECK_WORDS.skipped, icon: CircleSlashIcon, tone: QUIET },
  neutral: { label: CHECK_WORDS.neutral, icon: CircleDashedIcon, tone: QUIET },
};
export function CheckIcon({ state }: { readonly state: CheckState }) {
  const { icon: CheckedIcon, tone } = CHECK_LOOKS[state];
  return <CheckedIcon className={cn("size-3.5 shrink-0", tone)} />;
}

export const CHECKED_LOOKS: Readonly<Record<Checked, Look>> = {
  passing: { label: CHECKED_WORDS.passing, icon: CircleCheckIcon, tone: GREEN },
  failing: { label: CHECKED_WORDS.failing, icon: CircleXIcon, tone: "text-destructive" },
  pending: { label: CHECKED_WORDS.pending, icon: CircleDotIcon, tone: AMBER },
};

const VERDICT_LOOKS: Readonly<Record<Verdict, Look>> = {
  approved: { label: VERDICT_WORDS.approved, icon: CircleCheckIcon, tone: GREEN },
  changesRequested: { label: VERDICT_WORDS.changesRequested, icon: CircleDotIcon, tone: AMBER },
  commented: { label: VERDICT_WORDS.commented, icon: MessageCircleIcon, tone: QUIET },
  asked: { label: VERDICT_WORDS.asked, icon: CircleDashedIcon, tone: QUIET },
};
export function VerdictIcon({ verdict }: { readonly verdict: Verdict }) {
  const { label, icon: VerdictSign, tone } = VERDICT_LOOKS[verdict];
  return <VerdictSign aria-label={label} className={cn("size-3.5 shrink-0", tone)} />;
}

export function Avatar({ person, className }: { readonly person: Person | null; readonly className?: string }) {
  const [failed, setFailed] = useState<string>();
  const url = person?.avatarUrl ?? undefined;
  return url === undefined || url === failed ? (
    <span
      aria-hidden
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-full bg-muted text-2xs font-medium text-muted-foreground",
        className,
      )}
    >
      {(person?.login ?? "?").slice(0, 1).toUpperCase()}
    </span>
  ) : (
    <img
      aria-hidden
      alt=""
      src={url}
      draggable={false}
      loading="lazy"
      referrerPolicy="no-referrer"
      className={cn("size-4 shrink-0 rounded-full bg-muted object-cover", className)}
      onError={() => {
        setFailed(url);
      }}
    />
  );
}

export const PersonLabel = ({ person }: { readonly person: Person | null }) => (
  <Tip says={person?.name ?? undefined}>
    <span className="flex min-w-0 items-center gap-1.5">
      <Avatar person={person} />
      <span className="truncate font-medium text-foreground">{loginOf(person)}</span>
    </span>
  </Tip>
);

export const LabelChip = ({ label: { name, color } }: { readonly label: Label }) => (
  <Badge
    size="sm"
    variant={color === null ? "secondary" : "label"}
    className="max-w-48 min-w-0 shrink justify-start"
    // SAFETY: React sets what begins with `--` as a property of its own, which its types do not know.
    {...(color === null ? {} : { style: { "--label": color } as CSSProperties })}
  >
    <span className="truncate">{name}</span>
  </Badge>
);

export const Logo = ({ forge, className }: { readonly forge: Pick<Forge, "logo">; readonly className?: string }) => (
  <svg aria-hidden viewBox="0 0 24 24" fill="currentColor" className={cn("size-4 shrink-0", className)}>
    <path d={forge.logo} />
  </svg>
);

/** `5m ago`, with the whole time on hover. */
export function Ago({ at }: { readonly at: number }) {
  const now = useNow();
  return (
    <Tip says={new Date(at).toLocaleString()}>
      <time dateTime={Iso.of(at)} className="whitespace-nowrap">
        {Elapsed.ago(at, now)}
      </time>
    </Tip>
  );
}

/** A page of a host. Its address is from there, so nothing but a web page is opened. */
export const PageLink = ({
  url,
  className,
  title,
  children,
}: {
  readonly url: string | null;
  readonly className?: string;
  readonly title?: string;
  readonly children: ReactNode;
}) =>
  url !== null && /^https?:\/\//.test(url) ? (
    <Tip says={title}>
      <a href={url} target="_blank" rel="noopener noreferrer" className={className}>
        {children}
      </a>
    </Tip>
  ) : (
    <Tip says={title}>
      <span className={className}>{children}</span>
    </Tip>
  );

/** For a small button, as large on a phone as a finger needs. */
export const OF_FINGERS = "max-md:h-10 max-md:px-3 max-md:text-sm";
