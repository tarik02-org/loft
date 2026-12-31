import { useEffect, useEffectEvent } from "react";

/** So long somebody holds something over what is folded before that unfolds, in milliseconds. */
const HELD = 700;

/** Calls `onHeld` once something that is dragged has stayed over this for a while. */
export function useHeld(isOver: boolean, onHeld: (() => void) | undefined): void {
  const isWaiting = isOver && onHeld !== undefined;
  const hold = useEffectEvent(() => onHeld?.());
  useEffect(() => {
    if (!isWaiting) {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      hold();
    }, HELD);
    return () => {
      window.clearTimeout(timer);
    };
  }, [isWaiting]);
}
