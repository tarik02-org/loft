import { millisOf, rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { Proposal } from "../../Contact.ts";
import type { ProposalId } from "../../Contact.ts";
import { roots } from "../statements.ts";

/** `contactId` is what they are a part of now. */
export const ProposalRow = Schema.Struct({
  ...Proposal.fields,
  state: Schema.Literals(["open", "agreed", "refused"]),
});
export type ProposalRow = typeof ProposalRow.Type;
type NewProposal = Omit<ProposalRow, "id" | "state" | "at">;

const asProposals = rows(ProposalRow);

/** What agents have proposed, and what the person said to it. */
export const makeProposalRows = Effect.fn("makeProposalRows")(function* () {
  const sql = yield* SqlClient.SqlClient;
  return {
    /** All of them, or those that wait for the person. The oldest first. */
    all: (state?: ProposalRow["state"]) =>
      sql`
        WITH RECURSIVE ${roots(sql)}
        SELECT p.id::text, r.root::text AS "contactId", p.reason,
          CASE WHEN p.note IS NULL THEN json_build_object('_tag', 'Same', 'otherId', o.root::text)
            ELSE json_build_object('_tag', 'Note', 'note', p.note) END AS about,
          p.thread_id::text AS "threadId", p.is_from_outside AS "isFromOutside", p.state, ${millisOf(sql, "p.made_at")} AS at
        FROM plugin_contacts.proposals p JOIN roots r ON r.id = p.contact_id LEFT JOIN roots o ON o.id = p.other_id
        WHERE ${state === undefined ? sql`true` : sql`p.state = ${state}`} ORDER BY p.made_at, p.id
      `.pipe(asProposals),
    add: ({ contactId, about, reason, threadId, isFromOutside }: NewProposal) =>
      Effect.flatMap(now, (time) =>
        Effect.asVoid(sql`
          INSERT INTO plugin_contacts.proposals (contact_id, other_id, note, reason, thread_id, is_from_outside, made_at)
          VALUES (${contactId}, ${about._tag === "Same" ? about.otherId : null},
            ${about._tag === "Note" ? about.note : null}, ${reason}, ${threadId}, ${isFromOutside}, ${time})
        `),
      ),
    /** Answers whether it still waited. */
    decide: (proposalId: ProposalId, state: Exclude<ProposalRow["state"], "open">) =>
      Effect.map(
        sql`
          UPDATE plugin_contacts.proposals SET state = ${state}
          WHERE id = ${uuid(proposalId)} AND state = 'open' RETURNING 1
        `,
        (decided) => decided.length > 0,
      ),
  };
});
