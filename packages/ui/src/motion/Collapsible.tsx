import { useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { InlineButton } from "#/base/button.tsx";
import { Fold } from "#/motion/Fold.tsx";
import { cn } from "#/base/utils.ts";
import { onResize } from "#/page/onResize.ts";

interface CollapsibleProps {
  readonly className?: string;
  /** How high it is when it is cut, in CSS, such as `4lh` for so many lines. */
  readonly folded: string;
  /** The class it has when all of it is shown. */
  readonly unfolded?: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly children: ReactNode;
}

/** Long text, cut until somebody asks for the rest. */
export function Collapsible({ className, folded, unfolded, expanded, onToggle, children }: CollapsibleProps) {
  const id = useId();
  const content = useRef<HTMLDivElement>(null);
  const [clipped, setClipped] = useState(false);
  useLayoutEffect(() => {
    const inner = content.current;
    const outer = inner?.parentElement;
    if (inner === null || outer === null || outer === undefined) {
      return undefined;
    }
    const measure = () => {
      setClipped(inner.offsetHeight > outer.clientHeight + 1);
    };
    measure();
    return onResize([inner, outer], measure);
  }, []);
  return (
    <div className="min-w-0 flex-1">
      <Fold id={id} open={expanded} folded={folded} className={cn(className, clipped && !expanded && CUT)}>
        <div ref={content} className={expanded ? unfolded : undefined}>
          {children}
        </div>
      </Fold>
      {(clipped || expanded) && (
        <InlineButton className="mt-1" tone="muted" aria-expanded={expanded} aria-controls={id} onClick={onToggle}>
          {expanded ? "Show less" : "Show more"}
        </InlineButton>
      )}
    </div>
  );
}

const CUT = "[mask-image:linear-gradient(to_bottom,black_calc(100%-1.25lh),transparent)]";
