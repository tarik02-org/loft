import { tokensOf } from "@loft/domain/Usage";
import { contextInWords } from "@loft/client/glance/blockWords";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { Button } from "@loft/ui/button";
import { GlanceBar, GlanceRow, useBlockMenu } from "@loft/ui/glance";
import { Spinner } from "@loft/ui/spinner";
import { cn } from "@loft/ui/utils";
import { GaugeIcon, Minimize2Icon } from "lucide-react";
import { useState } from "react";

import { useThreadGlance } from "#/components/glance/GlanceContext.ts";
import { contextNotice, shortTokens } from "@loft/domain/usageWords";

/** How full the context is, and where it is summed up. */
export function ContextBlock() {
  const { usage, isUsageComing, compact, openContext } = useThreadGlance();
  const canCompact = usage?.canCompact === true && !compact.isPending;
  /** How much there was as somebody asked for it: that it was not enough holds only until there is more. */
  const [askedAt, setAskedAt] = useState<number | null>();
  const sumUp = () => {
    setAskedAt(usage?.context);
    compact.mutate(undefined, { failed: SHOWN_HERE });
  };
  useBlockMenu(() => [
    {
      label: "Compact now",
      icon: Minimize2Icon,
      disabled: !canCompact,
      onSelect: sumUp,
    },
  ]);
  if (usage === undefined && isUsageComing) {
    return (
      <GlanceRow icon={<GaugeIcon aria-hidden />} below={<GlanceBar fill={0} tone="quiet" />} onClick={openContext}>
        Context
      </GlanceRow>
    );
  }
  // Without an answer nothing is known yet. After it was summed up, that is worth knowing.
  if (usage === undefined || (usage.context === null && tokensOf(usage.total) === 0)) {
    return null;
  }
  const { context, window, compactsAt } = usage;
  const isTight = contextNotice(usage) !== undefined;
  const isFull = context !== null && window !== null && context >= window * 0.95;
  const problem =
    compact.error?.message ??
    (compact.data === false && !compact.isPending && askedAt === context
      ? "There isn't enough to compact yet"
      : undefined);
  return (
    <>
      <GlanceRow
        icon={<GaugeIcon aria-hidden className={cn(isTight && "text-warning")} />}
        tip={contextInWords(usage)}
        detail={
          compact.isPending ? (
            <>
              <Spinner size="xs" />
              Compacting
            </>
          ) : (
            <span className={cn(isTight && "text-warning-foreground")}>
              {context === null ? "Unknown" : shortTokens(context)}
              {context !== null && window !== null && ` of ${shortTokens(window)}`}
            </span>
          )
        }
        below={
          window !== null && (
            <GlanceBar
              fill={((context ?? 0) / window) * 100}
              mark={compactsAt === null ? undefined : (compactsAt / window) * 100}
              tone={isFull ? "error" : isTight ? "warning" : "quiet"}
            />
          )
        }
        onClick={openContext}
      >
        Context
      </GlanceRow>
      {isTight && canCompact && (
        <div className="ps-8 pb-1.5">
          <Button size="xs" variant="outline" onClick={sumUp}>
            Compact now
          </Button>
        </div>
      )}
      {problem !== undefined && (
        <p
          className={cn(
            "ps-8 pe-2 pb-1.5 text-xs",
            compact.error === null ? "text-muted-foreground" : "text-error-foreground",
          )}
        >
          {problem}
        </p>
      )}
    </>
  );
}
