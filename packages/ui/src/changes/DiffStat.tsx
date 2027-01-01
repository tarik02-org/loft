import type { Lines } from "@loft/domain/changes";
import { cn } from "#/base/utils.ts";

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const countOf = (count: number): string => (count < 1000 ? String(count) : compact.format(count).toLowerCase());

interface DiffStatProps extends Lines {
  readonly className?: string;
  /** Without columns, for one that stands alone. */
  readonly inline?: boolean;
  readonly omitZero?: boolean;
}

/** How many lines came, and how many went. */
export const DiffStat = ({ added, removed, className, inline = false, omitZero = false }: DiffStatProps) => (
  <span
    role="group"
    aria-label={`${added} additions, ${removed} deletions`}
    className={cn(
      inline
        ? "inline-flex items-center gap-1 align-middle tabular-nums"
        : "inline-grid grid-cols-[4ch_4ch] gap-2 text-right align-middle tabular-nums",
      className,
    )}
  >
    {omitZero && added === 0 && removed === 0 && (
      <span aria-hidden className="font-mono text-faint-foreground">
        0
      </span>
    )}
    {(!omitZero || added > 0) && (
      <span aria-hidden className="font-mono text-success-foreground">
        +{countOf(added)}
      </span>
    )}
    {(!omitZero || removed > 0) && (
      <span aria-hidden className="font-mono text-destructive-foreground">
        -{countOf(removed)}
      </span>
    )}
  </span>
);
