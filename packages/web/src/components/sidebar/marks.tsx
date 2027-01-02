import { useIsUnsure } from "@loft/client/connection/connection";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import { Spinner } from "@loft/ui/spinner";
import { Tip } from "@loft/ui/Tip";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import {
  CircleQuestionMarkIcon,
  HourglassIcon,
  CircleCheckIcon,
  CircleXIcon,
  RadioIcon,
  CircleStopIcon,
} from "lucide-react";

import { awaitsWords } from "@loft/client/projects/markWords";
import { isFailedWorking, standOf, standWords, whileUnsure } from "@loft/client/projects/standing";
import type { Stand } from "@loft/client/projects/standing";
import type { Mark } from "@loft/client/projects/threadList";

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

/** The one sign of a row: what a person would want to know of it. What is behind that is told to who points at it. */
export function Sign({ stand }: { readonly stand: Stand | undefined }) {
  const now = useNow();
  const shown = useIsUnsure() ? whileUnsure(stand) : stand;
  const label = shown === undefined ? "" : standWords(shown, now);
  return (
    <span className="flex size-4 shrink-0 items-center justify-center">
      {stand?.unread && <span className="sr-only" role="note" aria-label="Unread" />}
      {stand?.isBack && <span className="sr-only" role="note" aria-label="Back from snooze" />}
      {shown === undefined || shown.state === "idle" ? null : shown.state === "working" ? (
        <Tip says={label}>
          <span className="flex">
            <Spinner size="xs" className="text-primary" aria-label={label} />
          </span>
        </Tip>
      ) : isFailedWorking(shown) ? (
        <Tip says={label}>
          <span role="status" aria-label={label} className="flex shrink-0">
            <Spinner size="xs" className="text-destructive" role={undefined} aria-label={undefined} aria-hidden />
          </span>
        </Tip>
      ) : (
        <Tip says={label}>
          {shown.state === "needsYou" ? (
            <CircleQuestionMarkIcon role="img" aria-label={label} className="size-4 shrink-0 text-warning" />
          ) : shown.state === "waiting" ? (
            <HourglassIcon role="img" aria-label={label} className="size-3 shrink-0 opacity-70" />
          ) : shown.state === "listening" ? (
            <RadioIcon role="img" aria-label={label} className="size-4 opacity-70" />
          ) : shown.state === "failed" ? (
            <CircleXIcon role="img" aria-label={label} className="size-4 text-destructive" />
          ) : shown.state === "stopped" ? (
            <CircleStopIcon role="img" aria-label={label} className="size-4 text-muted-foreground" />
          ) : (
            <CircleCheckIcon
              role="img"
              aria-label={label}
              className={cn("size-4", shown.unread ? "text-success-foreground" : "text-faint-foreground")}
            />
          )}
        </Tip>
      )}
    </span>
  );
}

interface MarkerProps {
  readonly mark: Mark | undefined;
  /** What is waited for, where the mark is that. */
  readonly awaited?: ReadonlyArray<WaitsFor>;
  /** Whether a subagent below it is still running. */
  readonly worksBelow?: boolean;
}

/** The same of a thread outside of the list. */
export const Marker = ({ mark, awaited = NOTHING, worksBelow = false }: MarkerProps) => (
  <Sign stand={standOf({ mark, awaited, worksBelow })} />
);
