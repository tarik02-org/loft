import * as Effect from "effect/Effect";
import { ThreadId } from "@loft/domain/Thread";
import { usePreference } from "@loft/plugin/client/view";
import { isCalm } from "@loft/ui/appearance";
import { motionOf } from "@loft/ui/foldMotion";
import { cn } from "@loft/ui/utils";
import * as Schema from "effect/Schema";
import { useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";

import { BESIDE_GLANCE, hasRoomForGlance } from "#/components/glance/useGlance.ts";
import { UserMessage } from "#/components/timeline/Messages.tsx";
import { LONGER, carry, land, landed } from "@loft/ui/flight";
import { rowOf } from "@loft/client/message/sent";
import type { Sent } from "@loft/client/message/sent";
import { ThreadIdContext } from "@loft/client/thread/longParts";

/** What stands for a thread that the server has not made yet. */
const NO_THREAD = ThreadId.make("");

/** The name of the message field, on its way from a page to a thread. */
export const fieldOf = ({ id }: Sent) => `${id} field`;

interface LeavingProps {
  readonly sent: Sent;
  /** What is started from: it goes to where the thread has its message field, and all else fades. */
  readonly field: RefObject<HTMLElement | null>;
  readonly title: RefObject<HTMLElement | null>;
  /** Where the message is drawn, for `handOverTo`. */
  readonly message: RefObject<HTMLDivElement | null>;
  /** Whether the thread opens where no tabs are yet. */
  readonly isWithoutTabs: boolean;
}

/**
 * The page of a thread that is started, as it will be: the first message is there from the press on, and the thread
 * takes over from it once there is one.
 */
export function Leaving({ sent, field, title, message, isWithoutTabs }: LeavingProps) {
  const [isShown] = usePreference("glance/open", Schema.Boolean, true);
  const [area] = useState(() => field.current?.closest("[data-start]")?.parentElement?.getBoundingClientRect());
  const slot = useRef<HTMLDivElement>(null);
  const height = field.current?.offsetHeight ?? 0;
  useLayoutEffect(() => {
    const [from, to] = [field.current, slot.current];
    if (from === null || to === null) {
      return undefined;
    }
    const [now, then] = [from.getBoundingClientRect(), to.getBoundingClientRect()];
    // It gets narrower around its middle.
    const middle = then.left + then.width / 2 - now.left - now.width / 2;
    const { duration, easing } = motionOf(from);
    const timing = { duration: duration * LONGER, easing, fill: "forwards" } as const;
    const moves = [
      from.animate({ translate: ["0 0", `${middle}px ${then.top - now.top}px`], width: `${then.width}px` }, timing),
      ...(title.current === null
        ? []
        : [title.current.animate({ opacity: [1, 0] }, { ...timing, duration: duration / 2 })]),
    ];
    return () => {
      // Taken back only if it is still here: the server did not take the message.
      for (const move of from.isConnected ? moves : []) {
        move.reverse();
        move.onfinish = () => {
          move.cancel();
        };
      }
    };
  }, [field, title]);
  useLayoutEffect(() => (message.current === null ? undefined : land(sent.id, message.current)), [sent, message]);
  if (area === undefined) {
    return null;
  }
  return (
    <div
      inert
      data-leaving=""
      style={{ left: area.left, top: area.top, width: area.width, height: area.height }}
      className={cn(
        "pointer-events-none fixed flex flex-col [container-type:size]",
        isWithoutTabs && "pt-10",
        isShown && hasRoomForGlance(area.width) && BESIDE_GLANCE,
      )}
    >
      <div className="min-h-0 flex-1 overflow-hidden ps-(--workspace-gutter) pe-[calc(var(--workspace-gutter)+var(--glance-inset,0px))]">
        <div className="mx-auto max-w-(--chat-content-max-width) pt-4">
          <div ref={message}>
            <ThreadIdContext value={NO_THREAD}>
              <UserMessage row={rowOf(sent)} />
            </ThreadIdContext>
          </div>
        </div>
      </div>
      <div className="w-full ps-(--workspace-gutter) pe-[calc(var(--workspace-gutter)+var(--glance-inset,0px))] pb-3">
        <div ref={slot} className="mx-auto max-w-(--chat-content-max-width)" style={{ height }} />
      </div>
    </div>
  );
}

/** Whether a message that is sent now is to be seen leaving. */
export const isSeenLeaving = () => !isCalm() && !document.hidden;

/** Once all has arrived: keeps the picture while the thread is opened, which takes it from there. */
export const handOverTo = Effect.fnUntraced(function* (
  sent: Sent,
  message: HTMLElement | null,
  field: HTMLElement | null,
) {
  yield* Effect.promise(() => landed(sent.id));
  yield* Effect.forEach(
    field?.getAnimations() ?? [],
    // BOUNDARY: A cancelled animation rejects finished but no longer holds up the move.
    ({ finished }) => Effect.ignore(Effect.tryPromise(() => finished)),
    {
      concurrency: "unbounded",
    },
  );
  carry(sent.id, message);
  carry(fieldOf(sent), field);
});
