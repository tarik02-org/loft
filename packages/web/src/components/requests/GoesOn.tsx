import { LEFT } from "@loft/domain/Request";
import type { Request } from "@loft/domain/Request";
import * as Elapsed from "@loft/utils/Elapsed";
import { wakeTime } from "@loft/utils/wallClock";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { cn } from "@loft/ui/utils";
import { CircleQuestionMarkIcon } from "lucide-react";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";

import { useHolding } from "#/components/requests/useHolding.ts";

const SECOND = 1000;
const HOVER = 300;
const NOTHING_ALLOWED = "Nothing is allowed by that.";

interface Span {
  readonly to: number;
  /** Until when it stands still, as somebody is there. */
  readonly heldUntil: number;
}

/** What is left until a time, second by second, and none after it. */
function useLeft({ to, heldUntil }: Span) {
  const [now, setNow] = useState(() => Date.now());
  const isOver = to <= now;
  const isHeld = now < heldUntil;
  useEffect(() => {
    if (isOver) {
      return undefined;
    }
    const timer = window.setTimeout(
      () => {
        setNow(Date.now());
      },
      isHeld ? heldUntil - now : (to - now) % SECOND || SECOND,
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [now, to, heldUntil, isHeld, isOver]);
  return { left: Math.max(0, to - Math.max(now, heldUntil)), isHeld };
}

/** The icon of a card, whose circle gets shorter until its agent goes on. */
function Ring({ lasts, ...span }: Span & { readonly lasts: number }) {
  const { left, isHeld } = useLeft(span);
  // It glides to where it is a second later, and a device whose clock is wrong has no more than all of it.
  const share = lasts > 0 ? Math.min(1, Math.max(0, isHeld ? left : left - SECOND) / lasts) : 0;
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className="size-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx={12} cy={12} r={10} className="opacity-25 motion-reduce:opacity-100" />
      <circle
        data-runs-out=""
        cx={12}
        cy={12}
        r={10}
        pathLength={1}
        strokeLinecap="butt"
        strokeDasharray="1 1"
        transform="rotate(-90 12 12)"
        className="transition-[stroke-dashoffset] duration-1000 ease-linear motion-reduce:hidden"
        style={{ strokeDashoffset: share - 1 }}
      />
      <path d="M9 9.5a3 2.5 0 0 1 6 0c0 2-2 2-3 3.5" />
      <path d="M12 17h.01" />
    </svg>
  );
}

function UntilThen(span: Span) {
  const { left, isHeld } = useLeft(span);
  const time = Elapsed.bySecond(Math.ceil(left / SECOND) * SECOND);
  return `${isHeld ? "Waits while you are here, then continues" : "Continues"} without you in ${time}. ${NOTHING_ALLOWED}`;
}

/** An icon that says more to whoever rests on it, or presses it: a finger has no other way. */
const Saying = ({
  label,
  says,
  children,
}: {
  readonly label: string;
  readonly says: ReactNode;
  readonly children: ReactNode;
}) => (
  <Popover>
    <PopoverTrigger
      openOnHover
      delay={HOVER}
      data-goes-on=""
      aria-label={label}
      className="-m-3 flex size-11 shrink-0 cursor-help items-center justify-center rounded-full text-warning outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      {children}
    </PopoverTrigger>
    <PopoverPopup
      side="top"
      align="start"
      padding="compact"
      initialFocus={false}
      finalFocus={false}
      className="max-w-72 text-sm tabular-nums"
    >
      {says}
    </PopoverPopup>
  </Popover>
);

/** The icon of a card that asks. Around it is how long its agent still waits, and at it what that means. */
export function CardMark({ request, isQuiet }: { readonly request: Request; readonly isQuiet: boolean }) {
  useHolding(request);
  const { createdAt, goesOnAt, leftAt, answer, held = { until: 0, lasted: 0 } } = request;
  const plain = (
    <CircleQuestionMarkIcon
      aria-hidden
      className={cn("size-5 shrink-0", isQuiet ? "text-icon-muted" : "text-warning")}
    />
  );
  if (answer === null && leftAt !== undefined) {
    return (
      <Saying label={LEFT} says={LEFT}>
        {plain}
      </Saying>
    );
  }
  return answer === null && goesOnAt !== undefined ? (
    <Saying
      label={`Continues without you at ${wakeTime(goesOnAt, createdAt)}, or later while you are here. ${NOTHING_ALLOWED}`}
      says={<UntilThen key={goesOnAt} to={goesOnAt} heldUntil={held.until} />}
    >
      <Ring key={goesOnAt} to={goesOnAt} heldUntil={held.until} lasts={goesOnAt - createdAt - held.lasted} />
    </Saying>
  ) : (
    plain
  );
}
