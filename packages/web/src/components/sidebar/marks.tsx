import { useIsUnsure } from "@loft/client/connection/connection";
import type * as Thread from "@loft/domain/Thread";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import { Spinner } from "@loft/ui/spinner";
import { Tip } from "@loft/ui/Tip";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import {
  AlarmClockIcon,
  BotIcon,
  CircleQuestionMarkIcon,
  GitForkIcon,
  HourglassIcon,
  RadioTowerIcon,
  UnplugIcon,
} from "lucide-react";

import { awaitsWords, LISTENING_WORDS, MARK_WORDS, subagentWords } from "@loft/client/projects/markWords";
import type { Mark } from "@loft/client/projects/threadList";

export const NeedsYou = ({ className }: { readonly className: string }) => (
  <CircleQuestionMarkIcon
    role="img"
    aria-label={MARK_WORDS.needsYou}
    className={cn("shrink-0 text-warning", className)}
  />
);

/** That a thread rests until something happens elsewhere. It asks for nothing, so it stays beside the marker, and gray. */
export function Listening({ state }: { readonly state: "hears" | "cannot" | undefined }) {
  if (state === undefined) {
    return null;
  }
  const [Icon, label] = [state === "hears" ? RadioTowerIcon : UnplugIcon, LISTENING_WORDS[state]];
  return (
    <Tip says={label}>
      <span className="flex shrink-0 opacity-70 group-focus-within/row:opacity-0 group-hover/row:opacity-0">
        <Icon role="img" aria-label={label} className="size-3" />
      </span>
    </Tip>
  );
}

const NOTHING: ReadonlyArray<WaitsFor> = [];

interface AwaitsProps {
  readonly awaited: ReadonlyArray<WaitsFor>;
  readonly className?: string;
}

/** That a thread rests and goes on by itself with its work, once something ends or a time has come. */
export function Awaits({ awaited, className }: AwaitsProps) {
  const now = useNow();
  const label = awaitsWords(awaited, now);
  return (
    <Tip says={label}>
      <span className={cn("flex shrink-0 opacity-70", className)}>
        <HourglassIcon role="img" aria-label={label} className="size-3" />
      </span>
    </Tip>
  );
}

interface MarkerProps {
  readonly mark: Mark | undefined;
  /** What is waited for, where the mark is that. */
  readonly awaited?: ReadonlyArray<WaitsFor>;
  /** Whether it has come back from being snoozed. */
  readonly isBack?: boolean;
  /** Shown while there is nothing else to say: its name ends like that of what it is from. */
  readonly isFork?: boolean;
  /** How a subagent has ended, shown in the same way. */
  readonly subagent?: Thread.ThreadState | undefined;
}

/** The marks that are no more than a dot. */
const DOTS = { failed: "bg-destructive", hasFailed: "bg-destructive", unread: "bg-primary" } as const;

/** Not before the server has said so: whatever this device had, the agent may be done by now. */
const Working = () => !useIsUnsure() && <Spinner size="xs" className="text-primary" aria-label={MARK_WORDS.running} />;

/** Says only what a person would want to know: that it needs them, works, or has something for them. */
export const Marker = ({ mark, awaited = NOTHING, isBack = false, isFork = false, subagent }: MarkerProps) => (
  <span className="flex size-3 shrink-0 items-center justify-center">
    {mark === "needsYou" ? (
      <NeedsYou className="size-4" />
    ) : mark === "asks" ? (
      <Tip says="Has a question, but continues without an answer">
        <CircleQuestionMarkIcon role="img" aria-label={MARK_WORDS.asks} className="size-3.5 shrink-0 opacity-70" />
      </Tip>
    ) : mark === "running" ? (
      <Working />
    ) : mark === "awaits" ? (
      <Awaits awaited={awaited} />
    ) : mark === undefined ? (
      subagent !== undefined ? (
        <BotIcon role="img" aria-label={subagentWords(subagent)} className="size-3.5 shrink-0 opacity-70" />
      ) : (
        isFork && <GitForkIcon role="img" aria-label="Fork" className="size-3 shrink-0 opacity-70" />
      )
    ) : isBack && mark === "unread" ? (
      <AlarmClockIcon role="img" aria-label="Back from being snoozed" className="size-3.5 shrink-0 text-primary" />
    ) : (
      <span
        role="img"
        aria-label={MARK_WORDS[mark]}
        data-planned=""
        className={cn("size-2 rounded-full", DOTS[mark])}
      />
    )}
  </span>
);
