import { asked, makeAtomically } from "@loft/database/Store";
import { evidentSecret } from "@loft/domain/evidentSecret";
import * as Effect from "effect/Effect";

import { LONGEST_NOTE, LONGEST_REASON } from "../Contact.ts";
import type { ContactId, ContactLine, Proposal, ProposalId } from "../Contact.ts";
import type { Contacts, Proposed } from "./Contacts.ts";
import type { ContactStore } from "./ContactStore.ts";
import { quietly } from "./discreetly.ts";
import { invalid } from "./invalid.ts";
import type { Joining } from "./joining.ts";
import type { ProposalRow } from "./store/proposals.ts";

type About = Proposal["about"];

/** Whether two proposals come to the same. That one is another one is so in either order. */
const isAlike = (one: Pick<Proposal, "contactId" | "about">, other: Pick<Proposal, "contactId" | "about">): boolean => {
  if (one.about._tag === "Note" || other.about._tag === "Note") {
    return (
      one.about._tag === "Note" &&
      other.about._tag === "Note" &&
      one.contactId === other.contactId &&
      one.about.note === other.about.note
    );
  }
  return (
    (one.contactId === other.contactId && one.about.otherId === other.about.otherId) ||
    (one.contactId === other.about.otherId && one.about.otherId === other.contactId)
  );
};

/** Takes what agents propose, and does what the person agrees to. `lines` are all contacts, as the person sees them. */
export const makeProposing = Effect.fn("makeProposing")(function* (
  store: ContactStore["Service"],
  { mustBe, locked, joined }: Joining,
  lines: Effect.Effect<ReadonlyArray<ContactLine>>,
) {
  const atomically = yield* makeAtomically();

  /** Why something would be no use, or wrong. */
  const troubleWith = Effect.fnUntraced(function* (id: ContactId, about: About) {
    const all = yield* lines;
    const one = all.find((line) => line.id === id);
    if (about._tag === "Note") {
      const { note } = about;
      return note === "" || note.length > LONGEST_NOTE || note === one?.note
        ? `A new note has from 1 to ${LONGEST_NOTE} characters, and says something else than before`
        : undefined;
    }
    const other = all.find((line) => line.id === about.otherId);
    return one === undefined || id === about.otherId
      ? "They are one already"
      : other !== undefined && one.isBot !== other.isBot
        ? "One of them is a bot and the other is not, so they are not the same"
        : undefined;
  });

  /** Within a transaction. */
  const carriedOut = Effect.fnUntraced(function* ({ id, contactId, about }: ProposalRow) {
    // It may be refused at the same moment.
    if (!(yield* asked(store.proposals.decide(id, "agreed")))) {
      return;
    }
    if (about._tag === "Same") {
      yield* joined(about.otherId, contactId, "agent");
    } else {
      yield* asked(store.contacts.save({ ...(yield* locked(contactId)), note: about.note }));
    }
  });

  return {
    propose: Effect.fn("Contacts.propose")(function* ({ contactId, about, reason, threadId, isForOutside }: Proposed) {
      const id = yield* mustBe(contactId);
      const wanted: About =
        about._tag === "Same"
          ? { _tag: "Same", otherId: yield* mustBe(about.otherId) }
          : { _tag: "Note", note: about.note.trim() };
      const trouble = yield* troubleWith(id, wanted);
      if (trouble !== undefined) {
        return yield* invalid(trouble);
      }
      const secret = evidentSecret(wanted._tag === "Note" ? wanted.note : "") ?? evidentSecret(reason);
      if (secret !== undefined) {
        return yield* invalid(`There is a secret in it: ${secret}. Leave it out`);
      }
      if (reason.length > LONGEST_REASON) {
        return yield* invalid(`A reason has up to ${LONGEST_REASON} characters`);
      }
      const before = (yield* asked(store.proposals.all())).filter((one) =>
        isAlike(one, { contactId: id, about: wanted }),
      );
      if (before.some(({ state }) => state === "refused")) {
        return yield* invalid("The person has refused this before. Do not propose it again");
      }
      if (before.some(({ state }) => state === "open")) {
        return yield* invalid("This is proposed already, and waits for the person");
      }
      const isFromOutside = isForOutside || (yield* asked(store.appeared.hasWriter(threadId)));
      yield* asked(store.proposals.add({ contactId: id, about: wanted, reason, threadId, isFromOutside }));
      return undefined;
    }, quietly),
    proposals: quietly(
      Effect.map(asked(store.proposals.all("open")), (all) =>
        all
          // Those may be one by now.
          .filter(({ contactId, about }) => about._tag === "Note" || about.otherId !== contactId)
          .map(({ state: _state, ...proposal }): Proposal => proposal),
      ),
    ),
    decide: Effect.fn("Contacts.decide")(function* ({ agreed, refused }) {
      yield* Effect.forEach(refused, (id) => asked(store.proposals.decide(id, "refused")), { discard: true });
      const failed: Array<{ readonly id: ProposalId; readonly detail: string }> = [];
      for (const id of agreed) {
        yield* Effect.gen(function* () {
          // Anew for each, as the one before may have made some of them one.
          const proposal = (yield* asked(store.proposals.all("open"))).find((one) => one.id === id);
          yield* proposal === undefined ? Effect.void : carriedOut(proposal);
        }).pipe(
          atomically,
          Effect.catchTag(["Rejected", "ContactGone"], ({ message }) =>
            Effect.sync(() => {
              failed.push({ id, detail: message });
            }),
          ),
        );
      }
      return failed;
    }, quietly),
  } satisfies Partial<Contacts["Service"]>;
});
