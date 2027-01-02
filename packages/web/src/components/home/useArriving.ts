import { draftIn } from "@loft/client/message/drafts";
import { sentHere } from "@loft/client/message/sent";
import { useWrittenOn, writtenOn } from "@loft/client/message/writtenOn";
import type { ThreadId } from "@loft/domain/Thread";
import { usePlaceStore } from "@loft/plugin/client/view";
import { isCalm } from "@loft/ui/appearance";
import { LONGER, takeOver } from "@loft/ui/flight";
import { motionOf } from "@loft/ui/foldMotion";
import { useIsSeen } from "@loft/ui/here";
import { useLayoutEffect, useState } from "react";
import type { RefObject } from "react";

import type { ComposerProps } from "#/components/composer/Composer.tsx";
import { fieldOf } from "#/components/home/Leaving.tsx";

/** What the page before did not have: the head of a thread and its side. */
const COMES = [
  [".dv-tabs-and-actions-container, [data-thread-head]", "0 -0.5rem"],
  ["[data-thread-side]", "0.5rem 0"],
] as const;

function bringIn(dock: Element) {
  if (isCalm()) {
    return;
  }
  for (const [what, from] of COMES) {
    for (const part of dock.querySelectorAll(what)) {
      const { duration, easing } = motionOf(part);
      part.animate({ opacity: [0, 1], translate: [from, "0 0"] }, { duration: duration * LONGER, easing });
    }
  }
}

interface Arriving {
  readonly field: RefObject<HTMLElement | null>;
  readonly composer: RefObject<Parameters<Extract<ComposerProps["ref"], (handle: never) => unknown>>[0]>;
}

/** Has a thread go on from the page that started it: with the message and the field where they were seen last, with what was written since, and with the focus. */
export function useArriving(threadId: ThreadId, { field, composer }: Arriving): void {
  const isSeen = useIsSeen();
  const [wasBehind] = useState(!isSeen);
  const store = usePlaceStore();
  const along = useWrittenOn(threadId);
  useLayoutEffect(() => {
    const first = sentHere.to(threadId)[0];
    return wasBehind || first === undefined || field.current === null
      ? undefined
      : takeOver(fieldOf(first), field.current);
  }, [threadId, field, wasBehind]);
  useLayoutEffect(() => {
    if (!isSeen || along === undefined) {
      return;
    }
    const dock = field.current?.closest("[data-dock]");
    const message = dock?.querySelector<HTMLElement>("[data-anchor]:has([data-part])");
    if (wasBehind && message) {
      takeOver(along.sent.id, message, true);
    }
    if (along.isFromPage && dock) {
      bringIn(dock);
    }
    writtenOn.arrive(threadId, { store, name: draftIn(threadId) });
    // The text is in the field by then, which is as high as it was, and no key has come in between.
    window.queueMicrotask(() => {
      if (wasBehind && field.current !== null) {
        takeOver(fieldOf(along.sent), field.current, true);
      }
      if (along.hasFocus) {
        composer.current?.focusNow();
        composer.current?.focus("end");
      }
    });
  }, [threadId, isSeen, along, wasBehind, store, field, composer]);
}
