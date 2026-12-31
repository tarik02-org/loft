import { useIsHere } from "@loft/ui/here";
import { useEffect, useEffectEvent, useState } from "react";

import type { TakenOut, Wanted } from "@loft/client/queries/credentials";

/** So long a value is on the page at most, in milliseconds. */
export const SHOWN_LASTS = 60_000;

/** Which one, and on which card, if it is on one. */
export type Hidden = Omit<Wanted, "proof">;

/** A value for as long as it is seen: it is gone after a minute, once a code is over, and with what shows it. */
export function useValueForNow(onOver: () => void = () => undefined) {
  const [taken, setTaken] = useState<Pick<TakenOut, "value" | "lasts">>();
  const over = useEffectEvent(onOver);
  const isHere = useIsHere();
  if (!isHere && taken !== undefined) {
    setTaken(undefined);
  }
  useEffect(() => {
    if (taken === undefined) {
      return undefined;
    }
    const timer = window.setTimeout(
      () => {
        setTaken(undefined);
        over();
      },
      Math.min(SHOWN_LASTS, taken.lasts ?? SHOWN_LASTS),
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [taken]);
  return {
    value: taken?.value,
    keep: ({ value, lasts }: TakenOut) => {
      setTaken(lasts === undefined ? { value } : { value, lasts });
    },
    letGo: () => {
      setTaken(undefined);
    },
  };
}

/** That the person has shown that it is them, for all that is on one card. The server says for how long. */
export function usePassing() {
  const [now, setNow] = useState<TakenOut["pass"]>();
  useEffect(() => {
    if (now === undefined) {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setNow(undefined);
    }, now.lasts);
    return () => {
      window.clearTimeout(timer);
    };
  }, [now]);
  return {
    pass: now?.pass,
    keep: ({ pass }: TakenOut) => {
      if (pass !== undefined) {
        setNow(pass);
      }
    },
    forget: () => {
      setNow(undefined);
    },
  };
}
export type Passing = ReturnType<typeof usePassing>;
