import type { Rejected } from "@loft/domain/error";
import type { ProjectId } from "@loft/domain/Project";
import type { Known } from "@loft/domain/Who";
import type { ZoneId } from "@loft/domain/Zone";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type {
  Contact,
  ContactGone,
  ContactId,
  ContactLine,
  HandleId,
  JoinId,
  Proposal,
  ProposalId,
  SaveContact,
} from "../Contact.ts";
import type { ThreadId } from "@loft/domain/Thread";
import type { For } from "./assembling.ts";

/** What an agent proposes. */
export interface Proposed {
  readonly contactId: ContactId;
  readonly about: Proposal["about"];
  readonly reason: string;
  readonly threadId: ThreadId;
  /** Whether a program outside has a hand in the call. Whether somebody has written in the thread is looked at besides. */
  readonly isForOutside: boolean;
}

/**
 * Who is who in all services. What is said of people never gets into the log, also not with an error of the database.
 */
export class Contacts extends Context.Service<
  Contacts,
  {
    /** Those that matter most first. */
    readonly list: (to: For) => Effect.Effect<ReadonlyArray<ContactLine>>;
    /**
     * These, in the same order, as `to` sees them. One that it knows nothing of is as the person sees them, and is not
     * `isHere`: what is told of it there is up to who asks.
     */
    readonly lines: (
      ids: ReadonlyArray<ContactId>,
      to: For,
    ) => Effect.Effect<ReadonlyArray<{ readonly line: ContactLine; readonly isHere: boolean }>>;
    /** One that is a part of another answers with that. */
    readonly get: (id: ContactId) => Effect.Effect<Contact, ContactGone>;
    /** What it is a part of now, or it itself; nothing if it is gone. */
    readonly rootOf: (id: ContactId) => Effect.Effect<ContactId | undefined>;
    /** Who these are in contacts, or would be, in the same order. */
    readonly idsOf: (people: ReadonlyArray<Known>) => Effect.Effect<ReadonlyArray<ContactId>>;
    /**
     * How services call those now who have no name here, as nobody may keep it. Without `zoneId`, whichever zone knows
     * them is asked. Who is not in the answer has none that anybody says.
     */
    readonly names: (
      lines: ReadonlyArray<ContactLine>,
      zoneId?: ZoneId | null,
    ) => Effect.Effect<ReadonlyMap<ContactId, string>>;
    /** What a conversation of the project may know. */
    readonly forProject: (id: ProjectId) => Effect.Effect<Exclude<For, "person">>;

    /** Takes somebody into a zone because the person chose them. */
    readonly bring: (who: Known, zoneId: ZoneId) => Effect.Effect<ContactId>;
    readonly save: (contact: SaveContact) => Effect.Effect<void, ContactGone | Rejected>;
    /** The first becomes a part of the second, but the person themselves is never a part of anybody. */
    readonly join: (id: ContactId, into: ContactId) => Effect.Effect<ContactId, ContactGone | Rejected>;
    readonly undoJoin: (id: JoinId) => Effect.Effect<void>;
    readonly separate: (id: HandleId) => Effect.Effect<ContactId, ContactGone | Rejected>;
    readonly remove: (id: ContactId) => Effect.Effect<void, Rejected>;

    /** Refused with words for the agent: what was refused once, or cannot be. */
    readonly propose: (proposed: Proposed) => Effect.Effect<void, ContactGone | Rejected>;
    readonly proposals: Effect.Effect<ReadonlyArray<Proposal>>;
    /** Answers with why some that were agreed to could not be done. They are still to be decided. */
    readonly decide: (decided: {
      readonly agreed: ReadonlyArray<ProposalId>;
      readonly refused: ReadonlyArray<ProposalId>;
    }) => Effect.Effect<ReadonlyArray<{ readonly id: ProposalId; readonly detail: string }>>;

    /**
     * Makes those one of whom two services have confirmed the same address. Services are asked for the address of each
     * who wrote, was named or was given something, once, and of nobody who was only seen.
     */
    readonly joinByAddress: Effect.Effect<void>;
    /** Writes down whom Loft is in services: the person signed in there, so that is who they are. */
    readonly meetMyself: Effect.Effect<void>;
    /** Lets go of who was only seen, once and long ago. */
    readonly forgetUnkept: Effect.Effect<void>;
  }
>()("@loft/plugin-contacts/server/Contacts") {}
