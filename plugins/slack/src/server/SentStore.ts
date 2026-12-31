import type { Stored } from "@loft/database/Store";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

export const SentId = Schema.String.pipe(Schema.brand("slack/SentId"));
export type SentId = typeof SentId.Type;

/** A place in a workspace, by Slack's own IDs. */
export interface SentTo {
  readonly teamId: string;
  readonly channel: string;
}

/**
 * The table `sent`: what agents have sent as the person. Slack tells of a message with the person's account, and may do so
 * before it has answered to whoever sent it. So one is written down before it goes out.
 */
export class SentStore extends Context.Service<
  SentStore,
  {
    readonly begin: (to: SentTo) => Stored<SentId>;
    /** By which time Slack knows it. */
    readonly done: (id: SentId, ts: string) => Stored<void>;
    /** It was surely not sent. */
    readonly forget: (id: SentId) => Stored<void>;
    /**
     * Which of these were sent by agents, and which may be one that is on its way there: its time is not known yet. If
     * nobody has said it after a minute, nobody will. Then those that came about then count as sent by agents.
     */
    readonly among: (
      to: SentTo,
      times: ReadonlyArray<string>,
    ) => Stored<{ readonly sent: ReadonlySet<string>; readonly onItsWay: ReadonlySet<string> }>;
  }
>()("slack/SentStore") {}
