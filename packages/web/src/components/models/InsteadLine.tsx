import type { InsteadOf } from "@loft/domain/Thread";

import { untilWords } from "@loft/client/models/insteadWords";
import { inWords } from "@loft/domain/providerWords";
import { useNow } from "@loft/ui/useNow";

interface InsteadLineProps {
  readonly insteadOf: InsteadOf;
  /** What it stands for, by its name. */
  readonly name: string;
}

/** Why something else runs a thread than what it was given, and until when. */
export function InsteadLine({ insteadOf: { why, until }, name }: InsteadLineProps) {
  const now = useNow();
  return (
    <div className="grid gap-0.5 border-t border-border/70 bg-muted/40 px-3 py-2 text-xs">
      <p>
        Instead of {name} {untilWords(until, now)}
      </p>
      <p className="line-clamp-3 max-w-96 text-pretty text-muted-foreground">{inWords(why)}</p>
    </div>
  );
}
