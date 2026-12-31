import { mentionHref } from "@loft/domain/Mention";
import { PluginId } from "@loft/domain/Plugin";
import { Known, placeOf } from "@loft/domain/Who";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import * as Schema from "effect/Schema";

/** The plugin, and what a message calls one of its people: `loft:contacts/person/<id>`. */
export const CONTACTS = "contacts";
export const PERSON = "person";

const id = Schema.String.check(Schema.isPattern(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/));
export const ContactId = id.pipe(Schema.brand("ContactId"));
export type ContactId = typeof ContactId.Type;
export const isContactId = Schema.is(ContactId);
export const HandleId = id.pipe(Schema.brand("HandleId"));
export type HandleId = typeof HandleId.Type;
export const ProposalId = id.pipe(Schema.brand("ProposalId"));
export type ProposalId = typeof ProposalId.Type;
export const JoinId = id.pipe(Schema.brand("JoinId"));
export type JoinId = typeof JoinId.Type;

export const LONGEST_NAME = 200;
export const LONGEST_NOTE = 2000;
export const LONGEST_REASON = 500;

/** How somebody came up in a conversation. */
export const How = Schema.Literals([
  /** They wrote a message of it. */
  "wrote",
  /** The person spoke of them. */
  "named",
  /** Something was given to them there, such as an issue. */
  "given",
  /** They were in what an agent read, and no more. */
  "seen",
]);
export type How = typeof How.Type;

/** Somebody in one service. */
export const Handle = Schema.Struct({
  id: HandleId,
  who: Known,
  /** For people: `GitHub`. */
  serviceName: Schema.String,
  /** Where they were met, or chosen. */
  zoneIds: Schema.Array(ZoneId),
});
export type Handle = typeof Handle.Type;

/** A person or a bot, with all that they are elsewhere. */
export const ContactLine = Schema.Struct({
  id: ContactId,
  /** What the person calls them, or their service; none if that lets nobody keep it, and it has to be asked for. */
  name: Schema.NullOr(Schema.String),
  note: Schema.String,
  /** The person that Loft works for. */
  isMe: Schema.Boolean,
  isBot: Schema.Boolean,
  /** Nobody has spoken of them or to them, and they have done no more than to be there. */
  isOnlySeen: Schema.Boolean,
  handles: Schema.Array(Handle),
});
export type ContactLine = typeof ContactLine.Type;

/** Who said that two are one. */
export const JoinedBy = Schema.Literals([
  "person",
  /** An agent proposed it, and the person agreed. */
  "agent",
  /** Two services have confirmed the same address. */
  "address",
]);
export type JoinedBy = typeof JoinedBy.Type;

/** That two were made one. */
const Join = Schema.Struct({
  id: JoinId,
  by: JoinedBy,
  /** What was joined, as far as it is still a part of this one. */
  handles: Schema.Array(Handle),
  at: Schema.Finite,
});
type Join = typeof Join.Type;

export const CameUp = Schema.Struct({ threadId: ThreadId, how: How, at: Schema.Finite });
export type CameUp = typeof CameUp.Type;

export const Contact = Schema.Struct({
  ...ContactLine.fields,
  /** Only what the person has called them. */
  ownName: Schema.NullOr(Schema.String),
  /** Those that are a part of this one now. Links to them lead here. */
  parts: Schema.Array(ContactId),
  /** What the person said of whether it is a bot, where no service says it. */
  isBotSaid: Schema.NullOr(Schema.Boolean),
  /** The last one first. */
  joins: Schema.Array(Join),
  /** The latest first. */
  cameUp: Schema.Array(CameUp),
});
export type Contact = typeof Contact.Type;

/** What an agent thinks of somebody. It changes nothing until the person agrees. */
export const Proposal = Schema.Struct({
  id: ProposalId,
  contactId: ContactId,
  about: Schema.Union([
    /** That this other one is the same. */
    Schema.TaggedStruct("Same", { otherId: ContactId }),
    /** Another note, in the place of the one there is. */
    Schema.TaggedStruct("Note", { note: Schema.String }),
  ]),
  reason: Schema.String,
  /** None once it is deleted. */
  threadId: Schema.NullOr(ThreadId),
  /** Whether somebody outside had a hand in the thread that says so, who may have had the agent think it. */
  isFromOutside: Schema.Boolean,
  at: Schema.Finite,
});
export type Proposal = typeof Proposal.Type;

/** Somebody whom a service has found. */
export const Found = Schema.Struct({
  /** That they have, or will have once they are chosen. */
  id: ContactId,
  who: Known,
  serviceName: Schema.String,
});
export type Found = typeof Found.Type;

export const SaveContact = Schema.Struct({
  contactId: ContactId,
  /** Empty for what the service calls them. */
  name: Schema.String,
  note: Schema.String,
  isBotSaid: Schema.NullOr(Schema.Boolean),
});
export type SaveContact = typeof SaveContact.Type;

export class ContactGone extends Schema.TaggedError<ContactGone>()("ContactGone", { id: Schema.String }) {
  override get message(): string {
    return "They are not in contacts any more";
  }
}

/** How messages and notes speak of somebody. */
export const linkOf = (contactId: ContactId): string =>
  mentionHref({ plugin: PluginId.make(CONTACTS), kind: PERSON, id: contactId });

/** Where a handle is, for people: `GitHub, github.com`. */
export const whereOf = ({ who, serviceName }: Pick<Handle, "who" | "serviceName">): string =>
  `${serviceName}, ${placeOf(who)}`;

/** What to call somebody whom nobody may keep the name of, before it is known: `Somebody in Jira, acme.atlassian.net`. */
export const somebodyIn = ([first]: ReadonlyArray<Handle>): string =>
  first === undefined ? "Somebody" : `Somebody in ${whereOf(first)}`;

/** Whether a service has said it of one of these: then it is nothing to ask a person. */
export const doServicesSay = (handles: ReadonlyArray<Pick<Handle, "who">>): boolean =>
  handles.some(({ who }) => who.isBot !== undefined);

/** By the word of the services, or else of the person. */
export const isBotBy = (said: boolean | null, handles: ReadonlyArray<Pick<Handle, "who">>): boolean =>
  doServicesSay(handles) ? handles.some(({ who }) => who.isBot === true) : said === true;
