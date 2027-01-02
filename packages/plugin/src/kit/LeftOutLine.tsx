import { DiffStat } from "@loft/ui/DiffStat";
import { Button } from "@loft/ui/button";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { cn } from "@loft/ui/utils";

import type { LeftOut } from "../client/leftOut.ts";

interface LeftOutLineProps {
  readonly hidden?: LeftOut | undefined;
  readonly folded?: LeftOut | undefined;
  readonly showHidden: () => void;
  readonly unfold: () => void;
  readonly className?: string;
}

/** Says which changes are not to be seen, and shows them with a press. */
export function LeftOutLine({ hidden, folded, showHidden, unfold, className }: LeftOutLineProps) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground", className)}>
      {hidden !== undefined && <Part {...hidden} action="Show" onPress={showHidden} />}
      {folded !== undefined && <Part {...folded} action="Expand" onPress={unfold} />}
    </div>
  );
}

interface PartProps extends LeftOut {
  readonly action: string;
  readonly onPress: () => void;
}

function Part({ says, lines, action, onPress }: PartProps) {
  const isPhone = useIsPhone();
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span>{says}</span>
      {lines !== undefined && (
        <>
          <span aria-hidden>·</span>
          <DiffStat {...lines} inline omitZero />
        </>
      )}
      <Button
        size={isPhone ? "default" : "xs"}
        variant="ghost"
        className={cn("px-1.5 text-link", isPhone && "h-10")}
        aria-label={`${action}: ${says}`}
        onClick={onPress}
      >
        {action}
      </Button>
    </span>
  );
}
