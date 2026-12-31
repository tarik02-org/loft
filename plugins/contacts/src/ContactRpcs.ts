import { Rejected } from "@loft/domain/error";
import type { SentAgain } from "@loft/domain/sentAgain";
import { Known } from "@loft/domain/Who";
import { ZoneId } from "@loft/domain/Zone";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import {
  Contact,
  ContactGone,
  ContactId,
  ContactLine,
  Found,
  HandleId,
  JoinId,
  Proposal,
  ProposalId,
  SaveContact,
} from "./Contact.ts";

/** An account at a service that people can be looked for with. */
export const SearchPlace = Schema.Struct({
  service: Schema.String,
  serviceName: Schema.String,
  key: Schema.String,
  /** `github.com`. */
  name: Schema.String,
  problem: Schema.NullOr(Schema.String),
});
export type SearchPlace = typeof SearchPlace.Type;

const one = { contactId: ContactId };

/** What the person does with contacts, who sees those of all zones. */
export class ContactRpcs extends RpcGroup.make(
  /** All, those that matter most first. */
  Rpc.make("list", { success: Schema.Array(ContactLine) }),
  /** The same as a conversation of the zone knows them. Without a zone it knows names alone. */
  Rpc.make("offered", { payload: { zoneId: ZoneId }, success: Schema.Array(ContactLine) }),
  Rpc.make("get", { payload: one, success: Contact, error: ContactGone }),
  /** How services call those now whose names nobody may keep, as far as they say it. */
  Rpc.make("names", {
    payload: { contactIds: Schema.Array(ContactId) },
    success: Schema.Array(Schema.Struct({ id: ContactId, name: Schema.String })),
  }),
  /** Where people can be looked for in the zone. */
  Rpc.make("places", { payload: { zoneId: ZoneId }, success: Schema.Array(SearchPlace) }),
  Rpc.make("search", {
    payload: { zoneId: ZoneId, service: Schema.String, key: Schema.String, words: Schema.String },
    success: Schema.Array(Found),
    error: Rejected,
  }),
  /** Takes somebody whom a service has found into the zone. */
  Rpc.make("bring", { payload: { who: Known, zoneId: ZoneId }, success: ContactId }),
  Rpc.make("save", { payload: SaveContact, error: Schema.Union([ContactGone, Rejected]) }),
  /** Both are one from then on: the first is a part of the second. Answers with the one that is left. */
  Rpc.make("join", {
    payload: { ...one, into: ContactId },
    success: ContactId,
    error: Schema.Union([ContactGone, Rejected]),
  }),
  Rpc.make("undoJoin", { payload: { joinId: JoinId } }),
  /** Somebody else has this handle. Answers with who does now. */
  Rpc.make("separate", {
    payload: { handleId: HandleId },
    success: ContactId,
    error: Schema.Union([ContactGone, Rejected]),
  }),
  /** Those that the person has not decided yet, the oldest first. */
  Rpc.make("proposals", { success: Schema.Array(Proposal) }),
  /** What is refused is not proposed again. Answers with why some of what was agreed to could not be done. */
  Rpc.make("decide", {
    payload: { agreed: Schema.Array(ProposalId), refused: Schema.Array(ProposalId) },
    success: Schema.Array(Schema.Struct({ id: ProposalId, detail: Schema.String })),
  }),
  Rpc.make("remove", { payload: one, error: Rejected }),
) {}

/** What it means to send one a second time. */
export const SENT_AGAIN = {
  list: "read",
  offered: "read",
  get: "read",
  names: "read",
  places: "read",
  search: "read",
  proposals: "read",
  decide: "same",
  bring: "same",
  save: "same",
  undoJoin: "gone",
  remove: "gone",
} as const satisfies Record<string, SentAgain>;
