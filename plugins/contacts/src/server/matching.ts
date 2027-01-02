import { asked, makeAtomically } from "@loft/database/Store";
import { mustBeThere } from "@loft/database/statements";
import type { Known } from "@loft/domain/Who";
import type { ZoneId } from "@loft/domain/Zone";
import { People } from "@loft/plugin/server/People";
import * as Effect from "effect/Effect";

import type { ContactStore } from "./ContactStore.ts";
import { quietly } from "./discreetly.ts";
import type { Joining } from "./joining.ts";
import type { HandleRow } from "./store/handles.ts";

/** How many services are asked about in one round. */
const ADDRESSES = 20;

/** Finds out who is one by what services say of them, and which of them is the person. */
export const makeMatching = Effect.fn("makeMatching")(function* (store: ContactStore["Service"], joining: Joining) {
  const people = yield* People;
  const atomically = yield* makeAtomically();
  const { mustBe, bothLocked, joinRows, joined } = joining;

  /** Asks for the address of a handle, and makes those one who have the same. */
  const compared = Effect.fnUntraced(function* ({ id, who, zoneIds }: HandleRow) {
    const marks = yield* Effect.forEach(zoneIds, (zoneId) => people.addressMark(who, [zoneId]));
    yield* asked(
      store.handles.noteAddress(
        id,
        marks.find((mark) => mark !== undefined),
      ),
    );
    yield* Effect.gen(function* () {
      const handle = yield* asked(store.handles.get(id));
      if (handle === undefined) {
        return;
      }
      for (const other of yield* asked(store.handles.sameAddress(id))) {
        const mine = yield* mustBe(handle.contactId);
        const wereOne = yield* asked(
          Effect.zipWith(store.joins.wereOne(other, mine), store.joins.wereOne(mine, other), (one, two) => one || two),
        );
        // What the person has taken apart stays so.
        yield* wereOne ? Effect.void : joined(mine, other, "address");
      }
    }).pipe(
      atomically,
      Effect.catchTag(["Rejected", "ContactGone"], () => Effect.void),
    );
  });

  const rejoinMyself = Effect.fnUntraced(function* (known: Known, zoneIds: ReadonlyArray<ZoneId>) {
    const me = yield* Effect.flatMap(asked(store.contacts.me), mustBeThere("contact"));
    yield* asked(store.handles.know(known, me, zoneIds));
    const [has] = yield* asked(store.handles.idsOf([known]));
    if (has === undefined || has === me) {
      return;
    }
    // They came up in a conversation before anybody knew that it is the person.
    const [from, to] = yield* bothLocked(has, me);
    const handles = yield* asked(store.handles.of(from.id));
    if (!from.isKept && handles.length === 1) {
      yield* asked(
        store.handles.move(
          handles.map(({ id }) => id),
          me,
        ),
      );
      yield* asked(store.contacts.setPartOf(from.id, me));
    } else if (!(yield* asked(store.joins.wereOne(from.id, me)))) {
      yield* joinRows(from, to, "person");
    }
  });

  return {
    joinByAddress: Effect.gen(function* () {
      for (const handle of yield* asked(store.handles.unaskedAddresses(ADDRESSES))) {
        yield* compared(handle).pipe(
          // It is asked for again with the next round, and the others are not held up.
          Effect.catchTag("PeopleProblem", (error) =>
            Effect.logDebug("A service did not say whether an address is confirmed", { error }),
          ),
        );
      }
    }).pipe(quietly, Effect.withSpan("Contacts.joinByAddress")),
    meetMyself: Effect.gen(function* () {
      for (const { known, zoneIds } of yield* people.own) {
        if (known.isBot !== true) {
          yield* rejoinMyself(yield* people.toKeep(known), zoneIds).pipe(
            atomically,
            // Notes that are too long together, or somebody who was removed meanwhile: it is as it was.
            Effect.catchTag(["Rejected", "ContactGone"], () => Effect.void),
          );
        }
      }
    }).pipe(quietly, Effect.withSpan("Contacts.meetMyself")),
  };
});
