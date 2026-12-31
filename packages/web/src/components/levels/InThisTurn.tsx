import type { Limiter, Others } from "@loft/client/choosing/levelNow";
import { cn } from "@loft/ui/utils";
import { Link } from "@tanstack/react-router";
import { Undo2Icon, XIcon } from "lucide-react";
import type { ReactElement } from "react";

import { SettingsLink } from "#/components/frame/SettingsLink.tsx";

type Within = (control: ReactElement) => ReactElement;
const asItIs: Within = (control) => control;

interface InThisTurnProps {
  readonly others: Others;
  readonly className: string;
  /** What a link and a button of it are within, where that has keys of its own, as a menu has. */
  readonly link?: Within;
  readonly button?: Within;
  /** Somebody goes to where a limit is set. */
  readonly onLeave: () => void;
}

const CONTROL =
  "relative rounded-sm outline-none after:absolute hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";
const LEADS = "flex min-w-0 underline underline-offset-4 after:-inset-1";
const NAME = "min-w-0 overflow-x-clip text-ellipsis whitespace-nowrap";

/**
 * Who else has a hand in the turn: each name leads to where the person says how far the agent goes for them, or to the
 * thread whose level it is, and the
 * cross beside it takes that off this turn.
 */
export function InThisTurn({
  others: { levels, limiters, onLift },
  className,
  link = asItIs,
  button = asItIs,
  onLeave,
}: InThisTurnProps) {
  const nameOf = ({ name, limitsAt, threadId }: Limiter) => {
    const shown = <span className={NAME}>{name}</span>;
    if (threadId !== undefined) {
      return link(
        <Link
          to="/threads/$threadId"
          params={{ threadId }}
          search={{}}
          className={cn(CONTROL, LEADS)}
          onClick={onLeave}
        >
          {shown}
        </Link>,
      );
    }
    return limitsAt === null
      ? shown
      : link(
          <SettingsLink
            section={limitsAt.page}
            row={limitsAt.row ?? undefined}
            className={cn(CONTROL, LEADS)}
            onClick={onLeave}
          >
            {shown}
          </SettingsLink>,
        );
  };
  // One name is cut where it is too long, so that the line stays one line. A title says too little then.
  const wraps = limiters.length > 1 || limiters.some(({ threadId }) => threadId !== undefined);
  return (
    <p className={cn("flex text-xs text-muted-foreground", wraps && "flex-wrap", className)}>
      {levels !== undefined && <span className="shrink-0 whitespace-pre">In this turn: {levels} · </span>}
      {limiters.map((limiter, index) => {
        const { id, name, isLifted } = limiter;
        const Icon = isLifted ? Undo2Icon : XIcon;
        return (
          <span key={`${id} ${limiter.limitsAt?.row ?? ""}`} className="flex max-w-full min-w-0">
            {!isLifted && nameOf(limiter)}
            {button(
              <button
                key="limit"
                type="button"
                aria-label={isLifted ? `Put the limit of ${name} back` : `Take the limit of ${name} off this turn`}
                className={cn(
                  CONTROL,
                  "flex min-w-0 cursor-pointer items-center after:-inset-y-2 after:-right-2 after:-left-1",
                )}
                onClick={() => {
                  onLift(limiter, !isLifted);
                }}
              >
                {isLifted && levels === undefined && index === 0 && (
                  <span className="shrink-0 whitespace-pre">No limit from </span>
                )}
                {isLifted && <span className={cn(NAME, levels !== undefined && "line-through")}>{name}</span>}
                <Icon aria-hidden className="ms-0.5 size-3.5 shrink-0" />
              </button>,
            )}
            {index < limiters.length - 1 && <span className="whitespace-pre">, </span>}
          </span>
        );
      })}
    </p>
  );
}
