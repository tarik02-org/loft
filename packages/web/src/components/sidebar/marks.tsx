import { useIsUnsure } from "@loft/client/connection/connection";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import { Spinner } from "@loft/ui/spinner";
import { Tip } from "@loft/ui/Tip";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import { CircleQuestionMarkIcon, HourglassIcon } from "lucide-react";

import { awaitsWords, MARK_WORDS } from "@loft/client/projects/markWords";
import { standOf, standWords } from "@loft/client/projects/standing";
import type { Stand } from "@loft/client/projects/standing";
import type { Mark } from "@loft/client/projects/threadList";

export const NeedsYou = ({ className }: { readonly className: string }) => (
  <CircleQuestionMarkIcon
    role="img"
    aria-label={MARK_WORDS.needsYou}
    className={cn("shrink-0 text-warning", className)}
  />
);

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

/** Not before the server has said so: whatever this device had, the agent may be done by now. */
const Working = () => !useIsUnsure() && <Spinner size="xs" className="text-primary" aria-label={MARK_WORDS.running} />;

/** The one sign of a row: what a person would want to know of it. What is behind that is told to who points at it. */
export function Sign({ stand }: { readonly stand: Stand | undefined }) {
  const now = useNow();
  const label = stand === undefined ? "" : standWords(stand, now);
  return (
    <span className="flex size-3 shrink-0 items-center justify-center">
      {stand?.state === "working" ? (
        <Working />
      ) : (
        stand !== undefined && (
          <Tip says={label}>
            {stand.state === "needsYou" ? (
              <CircleQuestionMarkIcon role="img" aria-label={label} className="size-4 shrink-0 text-warning" />
            ) : stand.state === "waiting" ? (
              <HourglassIcon role="img" aria-label={label} className="size-3 shrink-0 opacity-70" />
            ) : (
              <span role="img" aria-label={label} data-planned="" className="size-2 rounded-full bg-primary" />
            )}
          </Tip>
        )
      )}
    </span>
  );
}

interface MarkerProps {
  readonly mark: Mark | undefined;
  /** What is waited for, where the mark is that. */
  readonly awaited?: ReadonlyArray<WaitsFor>;
}

/** The same of a thread outside of the list. */
export const Marker = ({ mark, awaited = NOTHING }: MarkerProps) => <Sign stand={standOf({ mark, awaited })} />;
