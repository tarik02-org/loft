import type { ThreadId } from "@loft/domain/Thread";
import type { ComponentType, ReactNode } from "react";

import { Opening } from "../Opening.ts";

export interface HintProps {
  readonly threadId: ThreadId;
  /** The last place in the thread: another one once it has gone on. */
  readonly at: number;
  /** Somebody sees the empty field of a thread whose agent is done. Ask for nothing while this is not so. */
  readonly isWanted: boolean;
  /** What the person may want to write there, in a line; nothing if there is none. */
  readonly children: (hint: string | undefined) => ReactNode;
}

/**
 * What an empty message field shows in grey, in the place of its usual words. The person takes it with Tab, or with a
 * button on a phone, to change or send it. Of several plugins the first that has one is shown.
 */
export class Hints extends Opening<Hints, ComponentType<HintProps>>()("@loft/plugin/web/Hints") {}
