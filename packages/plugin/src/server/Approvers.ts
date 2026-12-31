import type { Action } from "@loft/domain/Access";
import type { Category } from "@loft/domain/Category";
import type { ProjectId } from "@loft/domain/Project";
import type { Risk } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";
import type * as Effect from "effect/Effect";

import { Opening } from "../Opening.ts";

/** Something that the person wrote, or chose where an agent had asked them. */
export interface PersonsWord {
  readonly text: string;
  /**
   * What the agent had said to them right before it, or had asked, or what they quote of it: its words, which are no leave.
   * They only tell what those of the person are an answer to.
   */
  readonly answering?: string;
}

/**
 * What an agent wrote for another one, or for itself later, on the way from the person's words to what is done now. It is
 * no leave, also where it quotes them: it only tells which of their words this is about.
 */
export interface PassedOn {
  readonly passedOn: string;
  /** Whether it was sent at a time of its own, as a reminder is. */
  readonly isLater: boolean;
}
/**
 * What the person has written in the settings for the approver itself. It is their own word, and may be the reason for a
 * yes each time anew. What they say in the work counts before it.
 */
export interface StandingWord {
  readonly standing: string;
  /** What it holds for: `all work`, or `all of this work` where a nearer place says it. */
  readonly holds: string;
}
export type Step = StandingWord | PersonsWord | PassedOn;

/** What an agent is about to do, and what the person has said. */
export interface ToApprove {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  /** `detail` has the arguments, or the agent's reason: its words, which are no leave. */
  readonly action: Action;
  readonly category: Category | undefined;
  /** What it is about, and what is in doubt, as the tool says. */
  readonly about?: string | undefined;
  readonly doubt?: string | undefined;
  /**
   * First what the person has set, the widest place first. Then what they have said themselves, the oldest first, in the
   * work itself and where it goes back to, and what agents have passed on between. Nothing that a tool gave or a page said
   * is among it: a stranger's text must not give leave.
   */
  readonly steps: ReadonlyArray<Step>;
  /**
   * What else the person is asked in this work and has not answered: no yes and no no. This may be a variant of one of
   * them.
   */
  readonly unanswered: ReadonlyArray<{ readonly action: Action; readonly about?: string | undefined }>;
}

/** `reason` is for the person, and speaks to them: `you asked to merge #12`. */
export type Approval =
  /** `by` is which of the steps it goes by, from 0 on. If that is no word of the person that counts here, they are asked. */
  | { readonly _tag: "Allow"; readonly reason: string; readonly by: number }
  /** The same: what an agent wrote is no more a no of the person than a yes. */
  | { readonly _tag: "Refuse"; readonly reason: string; readonly by: number }
  /** The agent goes on sooner without an answer where the risk is `small`. It is `great` where nothing is said of it. */
  | { readonly _tag: "Ask"; readonly reason?: string; readonly risk?: Risk };

export interface Approver {
  /** Where a person chooses who decides: `The small model decides`. */
  readonly title: string;
  /** The person is asked if it takes longer than ten seconds, or breaks. */
  readonly decide: (one: ToApprove) => Effect.Effect<Approval>;
}

/**
 * Who decides before the person is asked. It hears only of what a soft word asks about, in work that the person alone has
 * a hand in: never of what always asks or never happens, and not of what the level of the thread itself asks.
 */
export class Approvers extends Opening<Approvers, Approver>()("@loft/plugin/server/Approvers") {}
