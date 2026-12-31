import { cn } from "@loft/ui/utils";
import { ArrowLeftIcon, ArrowRightIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { canStep, stepHistory } from "#/components/frame/steps.ts";
import { followSwipeSteps } from "#/components/frame/swipeSteps.ts";

function Arrow({ back, share }: { readonly back: boolean; readonly share: number }) {
  const Icon = back ? ArrowLeftIcon : ArrowRightIcon;
  return (
    <div
      data-swipe={back ? "back" : "forward"}
      className={cn(
        "absolute top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full shadow-lg ring-1 ring-border transition-[transform,opacity,background-color,color] ease-out motion-reduce:transform-none! motion-reduce:transition-none",
        back ? "left-0 motion-reduce:left-4" : "right-0 motion-reduce:right-4",
        share === 0 ? "opacity-0 duration-150" : "opacity-100 duration-75",
        share === 1 ? "bg-primary text-primary-foreground" : "bg-popover text-popover-foreground",
      )}
      style={{ transform: `translateX(${(back ? 1 : -1) * (150 * Math.sqrt(share) - 110)}%)` }}
    >
      <Icon className="size-5" />
      <svg viewBox="0 0 44 44" className="absolute inset-0 size-full -rotate-90" fill="none">
        <circle
          cx="22"
          cy="22"
          r="20"
          pathLength="1"
          stroke="currentColor"
          strokeWidth="2"
          strokeDasharray="1"
          strokeDashoffset={1 - share}
          className="transition-[stroke-dashoffset] duration-75 motion-reduce:transition-none"
        />
      </svg>
    </div>
  );
}

export function SwipeArrows() {
  const [progress, show] = useState(0);
  useEffect(
    () =>
      followSwipeSteps({
        step: stepHistory,
        progress: (value) => show(canStep(value < 0 ? -1 : 1) ? value : 0),
      }),
    [],
  );
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-[150] overflow-clip">
      <Arrow back share={Math.max(0, -progress)} />
      <Arrow back={false} share={Math.max(0, progress)} />
    </div>
  );
}
