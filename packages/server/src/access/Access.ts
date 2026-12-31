import type { CallId } from "@loft/domain/CallId";
import type * as Tool from "@loft/engine/Tool";
import type { Action } from "@loft/domain/Access";
import type { OfTool, Word } from "@loft/domain/Permission";
import type * as Thread from "@loft/domain/Thread";
import type { CredentialRef } from "@loft/domain/Credential";
import type { KeyAsk } from "@loft/domain/KeyUse";
import type { FolderAsk, Installed, Letter, PictureSent, SignUpAsk } from "@loft/domain/Request";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { KeyLeave } from "../credentials/KeyLeaves.ts";

/** What a key or a login is to be used for, by a command of an agent or by Loft for it. */
export interface KeyWanted extends KeyAsk {
  readonly command: string;
  /** Whether the person has said yes to the same in this thread before. It counts where they are asked once, and alone there. */
  readonly isAgreed?: boolean;
}

export interface Leave {
  /** Whether it has to leave nothing behind: `sandbox.ts`. */
  readonly inSandbox?: true;
  /** What a new login is to be called, if they said so. */
  readonly keptAs?: CredentialRef | undefined;
  /** Where the agent is to begin, if somebody was asked about folders: one for each. */
  readonly folders?: ReadonlyArray<string> | undefined;
  /** What the person made of what is sent as them, if they changed it. */
  readonly letter?: string | undefined;
}

/** An action with what is known of it. */
export interface Intended extends Action {
  /** What it is by itself, where nobody says anything of it, instead of what is usual for its kind. */
  readonly usual?: "allow" | "ask" | undefined;
  /** What it goes no further than: where that is allowed, so is this, unless somebody says something else of this itself. */
  readonly like?: Pick<Action, "kind" | "target"> | undefined;
  /** The tool that does it, if that is one of a plugin or of a server. */
  readonly of?: OfTool | undefined;
  /** Whether people may be offered to allow it for good, though its tool is dangerous: the word of who offers that. */
  readonly mayBeUsual?: true | undefined;
  /** Whether the person may let others ask for it, though its kind is a plugin's own: the word of who offers that. */
  readonly mayBeForOthers?: true | undefined;
  /** Of files and commands. */
  readonly place?: { readonly isWholeComputer: boolean };
  /** What it is about, in a line, where the detail does not say it. */
  readonly about?: string | undefined;
  /**
   * Set where a yes holds for as long as something goes on that a call of the thread has begun, by that call, and what is
   * said then in the place of `about`. For what the person alone has done, and not where it always asks.
   */
  readonly during?: { readonly callId: CallId; readonly about: string } | undefined;
  /** What the person should know before they decide. */
  readonly doubt?: string | undefined;
  /** What goes out with it, for them to look at. */
  readonly pictures?: ReadonlyArray<PictureSent> | undefined;
  /** Set for what the person is asked about each time, whatever anybody allows. */
  readonly isAlwaysAsked?: true | undefined;
  /** Set for what cannot be done in a sandbox: it is refused where commands are to run in one. */
  readonly isNeverInSandbox?: true | undefined;
  /**
   * Set for another side of what stands before it, such as a credential that a server is started with. One card is for
   * all of it and speaks of the first, which has to say this too. It is named by itself where the first asks nothing.
   */
  readonly isPartOf?: true | undefined;
  /**
   * Set where only the person says yes to it: it is allowed only by what names the tool itself, or this very target, and
   * not by a level, nor by what is said of all that is like it. And an approver has no say.
   */
  readonly isForPerson?: boolean | undefined;
  /**
   * Set where it goes further than all else of its kind: what allows that says nothing of this, and a yes is for this
   * once. An approver may give it.
   */
  readonly isFurther?: true | undefined;
  /**
   * Set for what goes to whom the agent answers anyway, as the words of an answer do. It is allowed on every level, and
   * whatever is said of all tools: only what names the tool, this very target or its set counts.
   */
  readonly isAnswer?: boolean | undefined;
  /** What an account is made with. It is asked about each time that nothing allows it. */
  readonly signUp?: SignUpAsk | undefined;
  /** What is sent as the person, which is for them alone to say, as with `isForPerson`. */
  readonly letter?: Letter | undefined;
  /**
   * What is put into Loft itself, which is for the person alone to say, as with `isForPerson`. While somebody else has a
   * hand in the turn they are asked each time. The `detail` is what the agent says of it.
   */
  readonly installs?: Installed | undefined;
  /** Of an environment that is brought in: where the agent wants to begin. */
  readonly folders?: FolderAsk | undefined;
}

/**
 * Decides what agents may do: by what policies, levels and people have said, and by the person where those leave it to
 * them. The one place that does. Others look at `Projects.saidIn` too, but only for what is refused anyway: to offer
 * less, or to say so early.
 */
export class Access extends Context.Service<
  Access,
  {
    /**
     * Returns once the action may be done, however long the person takes; fails with what to tell the agent if it may
     * not. The call must be `resumable`, and must do nothing before this returns that may not be done twice.
     */
    readonly check: (
      call: { readonly threadId: Thread.ThreadId; readonly callId: CallId },
      action: Intended,
    ) => Effect.Effect<Leave, Tool.ToolFailure>;
    /**
     * What an agent is told if the call may never do this, by what is said now; nothing if it may, or if the person would
     * be asked. For what was allowed before and is only done now. Nobody is asked.
     */
    readonly refusalOf: (
      call: { readonly threadId: Thread.ThreadId; readonly callId: CallId },
      action: Intended,
    ) => Effect.Effect<string | undefined>;
    /**
     * The same as `check` for a look by a tool of Loft's own, by its name. It finds only what the call reaches anyway, whoever
     * stands behind it, so it is no use of others' tools. What it is, is said here, and not by a name that others may
     * have too.
     */
    readonly checkLook: (
      call: { readonly threadId: Thread.ThreadId; readonly callId: CallId },
      tool: { readonly name: string; readonly detail: string },
    ) => Effect.Effect<Leave, Tool.ToolFailure>;
    /**
     * The same for several of one kind, or for the sides of one thing, that are done together or not at all. Each is
     * decided by itself, and the person is asked once, about all that they have to decide. Without any, nobody is asked.
     */
    readonly checkAll: (
      call: { readonly threadId: Thread.ThreadId; readonly callId: CallId },
      actions: ReadonlyArray<Intended>,
    ) => Effect.Effect<Leave, Tool.ToolFailure>;
    /**
     * Refuses a key that may be used for nothing here. For all else a command gets it, and is asked about each signature
     * by itself: `checkKeyUse`.
     */
    readonly checkKey: (threadId: Thread.ThreadId, ref: CredentialRef) => Effect.Effect<void, Tool.ToolFailure>;
    /** The same for commits of a command, before it runs and without asking anybody. */
    readonly commitsWith: (
      call: { readonly threadId: Thread.ThreadId; readonly callId: CallId },
      ref: CredentialRef,
    ) => Effect.Effect<Word>;
    /** Whether somebody says never. */
    readonly isDenied: (
      call: { readonly threadId: Thread.ThreadId; readonly callId: CallId },
      wanted: Pick<KeyWanted, "ref" | "use">,
    ) => Effect.Effect<boolean>;
    /** Whether a key may sign this, however long the person takes. A call asks once for each thing that is signed. */
    readonly checkKeyUse: (
      call: { readonly threadId: Thread.ThreadId; readonly callId: CallId },
      wanted: KeyWanted,
    ) => Effect.Effect<KeyLeave>;
  }
>()("@loft/server/access/Access") {}
