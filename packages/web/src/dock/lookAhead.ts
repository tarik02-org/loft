import type { OpenThreads } from "@loft/client/thread/OpenThreads";
import { knownNow } from "@loft/client/queries/together";
import { viewsAhead } from "@loft/client/views/ownedViews";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { makeRunning } from "@loft/utils/byItself";
import * as Effect from "effect/Effect";

import { isLineGood } from "#/connection/line.ts";
import { docks } from "#/dock/docks.ts";
import type { DockAddress } from "#/dock/docks.ts";

/** Has a thread read that somebody is about to open. */
export const lookAhead = (threads: OpenThreads["Service"], threadId: ThreadId) =>
  Effect.suspend(() => threads.read(threadId, isLineGood()));

const LINK = 'a[href^="/threads/"], a[href^="/projects/"]';
const PATH = /^\/(?<what>threads|projects)\/(?<id>[^/?#]+)$/;

const projectOf = (threadId: ThreadId) => knownNow().threads.find(({ id }) => id === threadId)?.projectId;

/** Who has moved the pointer so far, in pixels, drags what is under it. */
const DRAGS_FROM = 6;
/** By then whoever let go of a link has gone where it leads. */
const GONE_AFTER = 1000;

/** Has a project made ready behind what is shown while a link to it is held down, and leaves it at that if no click comes of it. */
function prepareWhileHeld(link: Element, from: PointerEvent, address: DockAddress): void {
  const leave = docks.prepare(address);
  const held = new AbortController();
  const options = { capture: true, passive: true, signal: held.signal };
  const giveUp = () => {
    held.abort();
    leave();
  };
  document.addEventListener("pointercancel", giveUp, options);
  document.addEventListener("dragstart", giveUp, options);
  document.addEventListener(
    "pointermove",
    ({ clientX, clientY }) => {
      if (Math.hypot(clientX - from.clientX, clientY - from.clientY) > DRAGS_FROM) {
        giveUp();
      }
    },
    options,
  );
  document.addEventListener(
    "pointerup",
    ({ target }) => {
      if (target instanceof Node && link.contains(target)) {
        held.abort();
        window.setTimeout(leave, GONE_AFTER);
      } else {
        giveUp();
      }
    },
    options,
  );
}

/**
 * Does so, and asks for what was begun in its project, as a button of the mouse or a finger goes down on what leads there.
 * That is some moments before it is a press, in which the mouse has its project made ready too: a finger that goes down
 * mostly scrolls. It goes on for as long as the scope is there.
 */
export const followPointing = Effect.fnUntraced(function* (threads: OpenThreads["Service"]) {
  const run = yield* makeRunning;
  const onDown = (event: PointerEvent) => {
    const { target, button } = event;
    const link = target instanceof Element ? target.closest<HTMLAnchorElement>(LINK) : null;
    const { what, id } = PATH.exec(link?.pathname ?? "")?.groups ?? {};
    if (link === null || id === undefined || button !== 0) {
      return;
    }
    const threadId = what === "threads" ? ThreadId.make(id) : undefined;
    if (threadId !== undefined) {
      run(lookAhead(threads, threadId));
    }
    const projectId = threadId === undefined ? ProjectId.make(id) : projectOf(threadId);
    if (projectId !== undefined) {
      run(viewsAhead(projectId));
      const isElsewhere = event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;
      if (event.pointerType === "mouse" && !isElsewhere) {
        if (threadId !== undefined) {
          run(threads.ahead(threadId));
        }
        prepareWhileHeld(link, event, { projectId, threadId, draft: false, file: undefined });
      }
    }
  };
  const options = { capture: true, passive: true };
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      document.addEventListener("pointerdown", onDown, options);
    }),
    () =>
      Effect.sync(() => {
        document.removeEventListener("pointerdown", onDown, options);
      }),
  );
});
