import type { ReactNode } from "react";

import { titleOf } from "#/components/settings/skills/choosables.ts";
import type { Choosable, Ticks } from "#/components/settings/skills/choosables.ts";

const CHECKBOX = "size-3.5 shrink-0 cursor-pointer accent-primary disabled:cursor-not-allowed max-sm:size-5";

interface TickProps {
  /** That of its label, which is pressed as the box is. */
  readonly className: string;
  readonly one: Choosable;
  readonly ticks: Ticks;
  readonly onTick: () => void;
  /** What it says beside the box. */
  readonly children?: ReactNode;
}

const isKept = ({ folder, taken }: Choosable, { dropped }: Ticks) => taken !== undefined && !dropped.has(folder);

/** Whether a skill is here afterwards. */
export const TakeTick = ({ className, one, ticks, onTick, children }: TickProps) => {
  const { folder, found, taken } = one;
  return (
    <label className={className}>
      <input
        type="checkbox"
        aria-label={`${taken === undefined ? "Import" : "Keep"} ${titleOf(one)}`}
        className={CHECKBOX}
        disabled={taken === undefined && (found?.problems.length ?? 0) > 0}
        checked={isKept(one, ticks) || ticks.added.has(folder)}
        onChange={onTick}
      />
      {children}
    </label>
  );
};

/** Whether it has the version then that is there now. */
export const NewerTick = ({ className, one, ticks, onTick, children }: TickProps) => (
  <label className={className}>
    <input
      type="checkbox"
      aria-label={`Newer version of ${titleOf(one)}`}
      className={CHECKBOX}
      disabled={!isKept(one, ticks)}
      checked={isKept(one, ticks) && ticks.updated.has(one.folder)}
      onChange={onTick}
    />
    {children}
  </label>
);
