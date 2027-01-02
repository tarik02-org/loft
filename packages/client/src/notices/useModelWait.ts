import { hasBackup, modelWaitOf } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import * as Elapsed from "@loft/utils/Elapsed";
import { wakeTime } from "@loft/utils/wallClock";

import type { Trouble } from "#/message/trouble.ts";
import { failureInWords } from "#/notices/modelFailure.ts";
import type { Act, Notice } from "#/notices/notice.ts";
import { useDecideFailover } from "#/queries/threads.ts";

const TRIED_FIRST = "Another thread tries it first";
/** `Tries again in 2d`, and for less than a minute `soon`. */
const triesAgain = (until: number, now: number): string => {
  const time = Elapsed.since(now, until);
  return `Tries again ${time === "now" ? "soon" : `in ${time}`}`;
};

interface ModelWaitOptions {
  readonly thread: Thread.Thread;
  readonly now: number;
  /** Leads to where a provider is let in again. */
  readonly openHealth: () => void;
}

/** Says that a thread waits for its model to answer again, and until when. */
export function useModelWait({ thread, now, openHealth }: ModelWaitOptions): {
  readonly notice: Notice | undefined;
  readonly troubles: ReadonlyArray<Trouble>;
} {
  const wait = thread.state === "running" ? modelWaitOf(thread) : undefined;
  const decide = useDecideFailover(thread.id, wait?.id ?? "");
  const act = (label: string, look: Act["look"], decision: "switch" | "stop"): Act => ({
    label,
    look,
    isOff: decide.isPending,
    run: () => {
      decide.mutate(decision, { failed: SHOWN_HERE });
    },
  });
  const noticeOf = ({ until, model, reason, name, ...pending }: Thread.PendingFailover): Notice => ({
    kind: "turn",
    id: "model wait",
    tone: "info",
    title: until !== null && until > now ? `Waiting for reset · ${wakeTime(until, now)}` : "Waiting for reset",
    detail: [
      model,
      failureInWords(reason),
      ...(until === null ? [] : [until > now ? triesAgain(until, now) : TRIED_FIRST]),
    ].join(" · "),
    role: "status",
    acts: [
      ...(hasBackup({ model, ...pending }) ? [act(`Switch to ${name}`, "first", "switch")] : []),
      act("Stop thread", "other", "stop"),
      ...(until === null
        ? [{ label: "Reset in Settings", look: "settings", isOff: false, run: openHealth } as const]
        : []),
    ],
  });
  return {
    notice: wait && noticeOf(wait),
    troubles: [{ title: "Couldn't change what the thread waits for", ...decide }],
  };
}
