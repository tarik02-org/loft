import { useFork } from "@loft/plugin/client/effects";
import { idle } from "@loft/ui/later";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import { startTransition, useEffect, useState } from "react";

import { isLineGood } from "#/connection/line.ts";

/** So long the tab in front has the page to itself. */
const FIRST_MOMENTS = "500 millis";
const turns = Semaphore.makeUnsafe(1);

/** `new` was not drawn yet, so that not even its code is asked for. `asleep` is all there, and does nothing. */
type Waking = "asleep" | "awake" | "new";

/**
 * How far a tab is there. Those behind another one wake up one after the other as soon as the page has nothing to do, so
 * that nobody waits for them who opens a project or comes back to it. On a line that is slow or paid for, one that nobody
 * has looked at waits until somebody does. One that may not go on sleeps, as when its project is left.
 */
export function useAwake(isShown: boolean, mayGoOn: boolean): Waking {
  const [waking, setWaking] = useState<Waking>(isShown ? "awake" : "new");
  if (mayGoOn && isShown && waking !== "awake") {
    setWaking("awake");
  }
  if (!mayGoOn && waking === "awake") {
    setWaking("asleep");
  }
  useFork(() => {
    if (!mayGoOn || waking === "awake" || (waking === "new" && !isLineGood())) {
      return undefined;
    }
    const wake = Effect.sync(() => {
      startTransition(() => {
        setWaking("awake");
      });
    });
    return Effect.andThen(Effect.sleep(FIRST_MOMENTS), turns.withPermit(Effect.andThen(idle, wake)));
  }, [waking, mayGoOn]);
  useEffect(
    () => () => {
      // Its project is not shown any more.
      setWaking((now) => (now === "awake" ? "asleep" : now));
    },
    [],
  );
  return waking;
}
