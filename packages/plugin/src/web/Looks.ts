import type { Mention } from "@loft/domain/Mention";
import type { Request } from "@loft/domain/Request";
import type { ThreadId, ToolCall } from "@loft/domain/Thread";
import type { Known } from "@loft/domain/Who";
import type { Toggles } from "@loft/ui/kept";
import type { ComponentType, ReactNode } from "react";

import { Opening } from "../Opening.ts";
import type { TabAddress } from "../client/Tab.ts";
import type { HandoverLook } from "./Handover.ts";
import type { Icon } from "./Tab.tsx";

/** What a plugin's call details component receives when a row of its tool call is opened. */
export interface CallViewProps {
  readonly call: ToolCall;
  /** What the call answered, without what its tool added for the agent; empty while it still runs or was cleaned up. */
  readonly answer: string;
  /** Whether the call has finished and produced a result; false while it is still running. */
  readonly isDone: boolean;
  readonly isError: boolean;
  readonly isCleaned: boolean;
  /** For the code blocks in its Markdown texts. */
  readonly wraps: Toggles;
  /** The generic view of the call, when the answer cannot be read as expected. */
  readonly fallback: ReactNode;
}

/** What the row of a call has, which the app draws. Its texts may be strangers', so they are plain. */
export interface CallRowLook {
  readonly icon: ReactNode;
  readonly title: string;
  /** Beside the title, for as much as there is room. */
  readonly summary: string;
  /** How that stands now, in a word. */
  readonly state?: string | undefined;
  /** Small buttons at its end. They are always in sight. */
  readonly actions?: ReactNode;
}

export interface CallRowProps extends Pick<CallViewProps, "call" | "answer"> {
  readonly children: (look: CallRowLook) => ReactNode;
}

/** How something looks that the plugin has in the server. Without a look, Loft shows it in words. */
export type Look =
  /**
   * The engine of the plugin, which has the plugin's ID: beside models, in a square, also where that is as large as a
   * letter. Without it, it is known by two letters of its name.
   */
  | { readonly of: "engine"; readonly icon: Icon }
  /** A way of handing a conversation over: `docs/internals/context.md`. */
  | (HandoverLook & { readonly of: "handover" })
  /**
   * Who wrote a message from outside, for a plugin that knows them. `children` is the plain look, with what the service
   * calls them.
   */
  | {
      readonly of: "writer";
      readonly View: ComponentType<{ readonly writer: Known; readonly children: ReactNode }>;
      /** What a text links to that names them: nothing while the plugin does not know them. */
      readonly Linked: ComponentType<{
        readonly writer: Known;
        readonly children: (mention: Mention | undefined) => ReactNode;
      }>;
    }
  /** What agents say to places of the plugin's service: `replies.ts` in `domain`. */
  | {
      readonly of: "reply";
      /** Where one goes, and whether it got there. Without it there is the short name that the agent wrote. */
      readonly Where: ComponentType<{
        readonly threadId: ThreadId;
        readonly to: string;
        /** Of the message that it is in; none while the agent writes that. */
        readonly position: number | undefined;
        /** Its number among those of the message, from 0 on. */
        readonly nth: number;
        readonly children: ReactNode;
      }>;
      /** Whom one mentions, by the ID that the agent wrote. */
      readonly Mentioned: ComponentType<{
        readonly threadId: ThreadId;
        readonly to: string;
        readonly id: string;
        /** `who` is nobody where nobody was called. */
        readonly children: (name: string, who: Known | undefined) => ReactNode;
      }>;
      /** At a message from there: whether nobody has answered it. */
      readonly Unanswered: ComponentType<{ readonly threadId: ThreadId; readonly sentAs: string }>;
    }
  /** Where else than to itself what a thread asks goes. Both show nothing where it goes nowhere else. */
  | {
      readonly of: "asks";
      /**
       * A `ComposerControl` at the message field of the thread, always in sight. What it says besides its icon is in
       * `data-yields`, and goes where there is no room.
       */
      readonly Sign: ComponentType<{ readonly threadId: ThreadId }>;
      /** Two or three words on the card of something that waits for the person, in the thread that shows it. */
      readonly Also: ComponentType<{ readonly threadId: ThreadId; readonly request: Request }>;
    }
  /** What the plugin has as equipment, by the keys of the rows. */
  | {
      readonly of: "equipment";
      /** Where a mention of one leads. Without it, to its row in the settings. */
      readonly tab?: (row: string) => TabAddress;
      /** A dialog in which a person looks at the host key of one that is `isUntrusted`. */
      readonly Trust?: ComponentType<{ readonly row: string; readonly onClose: () => void }>;
    }
  /** How opened rows of the plugin's tool calls look, by the names that agents call them by. */
  | {
      readonly of: "call";
      readonly views: Readonly<Record<string, ComponentType<CallViewProps>>>;
      /** The rows themselves, of calls that stand by themselves: `byItself` of `CallLooks`. */
      readonly rows?: Readonly<Record<string, ComponentType<CallRowProps>>>;
    };

export class Looks extends Opening<Looks, Look>()("@loft/plugin/web/Looks") {}
