import { useCallback, useLayoutEffect, useMemo, useRef } from "react";

/** What has only just come under a pointer or a finger was not meant: a press on it does nothing for so long. */
export const DEAF = 400;

export interface Deaf {
  /** Whether a press comes too soon. One that does has it begin anew, or whoever taps quickly would get through. */
  readonly takes: () => boolean;
  /** Something else is there to be pressed. */
  readonly begin: () => void;
}

/** For what is pressed in something that comes and changes. `about` is another one whenever something else is there. */
export function useDeaf(about: string): Deaf {
  const since = useRef(Infinity);
  const begin = useCallback(() => {
    since.current = performance.now();
  }, []);
  const takes = useCallback(() => {
    const isTooSoon = performance.now() - since.current < DEAF;
    if (isTooSoon) {
      begin();
    }
    return isTooSoon;
  }, [begin]);
  useLayoutEffect(() => {
    begin();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- something else to press has only just come, too
  }, [about, begin]);
  return useMemo(() => ({ takes, begin }), [takes, begin]);
}
