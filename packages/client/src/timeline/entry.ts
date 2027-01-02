import type { ChoiceWord } from "#/timeline/handoverWords.ts";
import type { Along } from "@loft/domain/Citation";
import type { CredentialCard } from "@loft/domain/CredentialCard";
import type { Request } from "@loft/domain/Request";
import type * as Thread from "@loft/domain/Thread";

import type { Mail } from "#/timeline/mail.ts";
import type { Answered, Said, Subagent, Work } from "#/timeline/row.ts";

// What went on in a turn, one after the other, before anything of it is folded or put together.

/** Something that happened outside, as one message may tell of several. */
export interface Woken {
  readonly id: string;
  readonly at: number;
  readonly item: Thread.ItemHead;
  /** Which one of the item's. */
  readonly index: number;
  readonly happening: Thread.Happening;
}

export interface Message extends Said {
  /** The item before it is of the same answer. */
  readonly goesOn: boolean;
  /** The agent rested after it, until it heard from a subagent, whose answer is at the call that started it. */
  readonly isRest?: boolean;
  readonly _tag: "Message";
  readonly id: string;
  readonly at: number;
  readonly streaming: boolean;
  /** All of it is here, though its item goes on: with calls. */
  readonly isSaid?: boolean;
}

export type Entry =
  | Message
  | { readonly _tag: "Work"; readonly work: Work }
  | { readonly _tag: "Subagent"; readonly subagent: Subagent }
  /** A subagent's answer that no card in the turn shows. */
  | { readonly _tag: "Report"; readonly id: string; readonly at: number; readonly report: Thread.ReportItem }
  | {
      readonly _tag: "Steer";
      readonly id: string;
      readonly at: number;
      readonly message: Thread.ItemHead;
      readonly mail: Mail | undefined;
    }
  /** What came while the agent worked. */
  | { readonly _tag: "Woken"; readonly woken: Woken }
  /** What a call, or a subagent, asks of the person. */
  | {
      readonly _tag: "Request";
      readonly request: Request;
      readonly by: string | undefined;
      readonly call?: Answered["call"];
    }
  /** Files that a call saved for the person, or what the agent hands on with its answer. */
  | { readonly _tag: "Files"; readonly id: string; readonly along: Along }
  /** Credentials that a call showed the person. */
  | { readonly _tag: "Cards"; readonly id: string; readonly cards: ReadonlyArray<CredentialCard> }
  /** What happened to the conversation itself. */
  | {
      readonly _tag: "Note";
      readonly choice?: ReadonlyArray<ChoiceWord> | undefined;
      readonly id: string;
      readonly at: number;
      readonly label: string;
      readonly text: string | undefined;
      readonly item: Thread.ItemHead;
      /** Whether it is behind the line of its turn, as nobody need know of it. */
      readonly folds?: boolean;
    }
  /** What a plugin put there. */
  | {
      readonly _tag: "Plugin";
      readonly id: string;
      readonly at: number;
      readonly item: Thread.ItemHead;
      readonly content: Thread.PluginItem;
    }
  | {
      readonly _tag: "Error";
      readonly id: string;
      readonly at: number;
      readonly title: string;
      readonly text: string;
      readonly item: Thread.ItemHead;
    };

/** A turn of the thread as it is drawn. */
export interface Shown {
  readonly files: Thread.Turn["files"];
  readonly compared: Thread.Turn["compared"];
  /** The position of its first item, which is known also while that is not loaded. */
  readonly first: number;
  readonly at: number;
  readonly prompt: Thread.ItemHead | undefined;
  /** What was answered to that, where an agent asked it. */
  readonly mail: Mail | undefined;
  readonly woken: ReadonlyArray<Woken>;
  readonly entries: ReadonlyArray<Entry>;
  readonly isWorking: boolean;
  readonly isStopped: boolean;
  /** The position of what it ended with, where its agent was only woken and had nothing to tell. */
  readonly quietAt: number | undefined;
  /** Whether it ended so that nobody sees what the agent answered. */
  readonly saidNothing: boolean;
  /** Who else than the person had a hand in it, by name. */
  readonly askedBy: ReadonlyArray<string> | undefined;
  readonly endedAt: number;
  readonly spent: Pick<Thread.Turn, "first" | "usage" | "isShared">;
}
