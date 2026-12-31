import * as Effect from "effect/Effect";
import { outermost } from "@loft/domain/CallId";
import type { CallId } from "@loft/domain/CallId";
import type * as Terminal from "@loft/domain/Terminal";
import type * as Thread from "@loft/domain/Thread";

import { positionOf } from "#/thread/find.ts";
import { findCommandTerminal } from "#/queries/terminals.ts";
import { wantedInThread } from "#/thread/wanted.ts";

/** Leads to a call in the conversation, and unfolds it. One of a script is in that. */
export function goToCall(threadId: Thread.ThreadId, turns: ReadonlyArray<Thread.Turn>, id: CallId): void {
  const callId = outermost(id);
  const position = positionOf(turns, callId);
  if (position !== Infinity) {
    wantedInThread.want(threadId, { place: { _tag: "Call", position, callId }, words: [] });
  }
}

/** Shows the terminal that a command ran in. Where there is none, or not any more, the command itself says most of it. */
export const openCommand = (
  threadId: Thread.ThreadId,
  turns: ReadonlyArray<Thread.Turn>,
  callId: CallId,
  showTerminal: (terminal: Terminal.Terminal) => void,
): Effect.Effect<void> =>
  findCommandTerminal(threadId, callId).pipe(
    Effect.orElseSucceed(() => undefined),
    Effect.map((terminal) => {
      if (terminal === undefined) {
        goToCall(threadId, turns, callId);
      } else {
        showTerminal(terminal);
      }
    }),
  );
