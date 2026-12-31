import { asked } from "@loft/database/Store";
import { mustBeThere } from "@loft/database/statements";
import * as Effect from "effect/Effect";

import { ContactGone, LONGEST_NOTE, isBotBy } from "../Contact.ts";
import type { ContactId, HandleId, JoinId, JoinedBy } from "../Contact.ts";
import type { ContactStore } from "./ContactStore.ts";
import type { ContactRow } from "./store/contacts.ts";
import { invalid } from "./invalid.ts";

const joinedNotes = (...notes: ReadonlyArray<string>): string => notes.filter((note) => note !== "").join("\n");

const rowIn = (found: ReadonlyArray<ContactRow>, id: ContactId) =>
  Effect.catchTag(
    Effect.fromNullishOr(found.find((one) => one.id === id)),
    "NoSuchElementError",
    () => new ContactGone({ id }),
  );

/** Makes people one, and takes them apart again. All of it is within a transaction. */
export const makeJoining = (store: ContactStore["Service"]) => {
  const mustBe = Effect.fnUntraced(function* (id: ContactId) {
    return (yield* asked(store.contacts.rootOf(id))) ?? (yield* new ContactGone({ id }));
  });
  /** For as long as it is changed. */
  const locked = Effect.fnUntraced(function* (id: ContactId) {
    return yield* rowIn(yield* asked(store.contacts.lock([id])), id);
  });
  /** The same of two, which may be one. */
  const bothLocked = Effect.fnUntraced(function* (one: ContactId, other: ContactId) {
    const found = yield* asked(store.contacts.lock([one, other]));
    return [yield* rowIn(found, one), yield* rowIn(found, other)] as const;
  });

  /** Within a transaction. Both are there, and are not the same. */
  const joinRows = Effect.fnUntraced(function* (from: ContactRow, to: ContactRow, by: JoinedBy) {
    const handles = yield* asked(store.handles.of(from.id));
    if (to.isMe && isBotBy(from.isBot, handles)) {
      return yield* invalid("A bot cannot be you");
    }
    const name = to.name ?? from.name;
    const note = joinedNotes(to.note, from.note);
    if (note.length > LONGEST_NOTE) {
      return yield* invalid(
        `Their notes together are longer than ${LONGEST_NOTE} characters. Make one of them shorter`,
      );
    }
    const handleIds = handles.map(({ id }) => id);
    yield* asked(store.handles.move(handleIds, to.id));
    yield* asked(store.contacts.save({ id: to.id, name, note, isBot: to.isBot ?? (to.isMe ? null : from.isBot) }));
    yield* asked(store.contacts.setPartOf(from.id, to.id));
    return yield* asked(
      store.joins.add({
        intoId: to.id,
        joinedId: from.id,
        handleIds,
        nameBefore: to.name,
        nameAfter: name,
        noteBefore: to.note,
        noteAfter: note,
        by,
      }),
    );
  });

  /** Within a transaction. Answers with who is themselves again. */
  const undone = Effect.fnUntraced(function* (joinId: JoinId) {
    const join = (yield* asked(store.joins.all())).find(({ id }) => id === joinId);
    if (join === undefined) {
      return undefined;
    }
    const [row] = yield* asked(store.contacts.lock([join.contactId]));
    const here = new Set((yield* asked(store.handles.of(join.contactId))).map(({ id }) => id));
    yield* asked(store.contacts.setPartOf(join.joinedId, null));
    yield* asked(
      store.handles.move(
        join.handleIds.filter((id) => here.has(id)),
        join.joinedId,
      ),
    );
    if (row !== undefined && row.id === join.intoId) {
      yield* asked(
        store.contacts.save({
          ...row,
          // What was changed since then stays.
          name: row.name === join.nameAfter ? join.nameBefore : row.name,
          note: row.note === join.noteAfter ? join.noteBefore : row.note,
        }),
      );
    }
    yield* asked(store.joins.end(joinId));
    return join.joinedId;
  });

  /** Within a transaction. */
  const joined = Effect.fnUntraced(function* (one: ContactId, other: ContactId, by: JoinedBy) {
    const [from, to] = yield* bothLocked(yield* mustBe(one), yield* mustBe(other));
    if (from.id === to.id) {
      return to.id;
    }
    const [part, whole] = from.isMe ? [to, from] : [from, to];
    yield* joinRows(part, whole, by);
    return whole.id;
  });

  return {
    mustBe,
    locked,
    bothLocked,
    joinRows,
    joined,
    undone,
    /** Gives a handle to somebody of its own: who it was before it was joined, or somebody new. */
    separated: Effect.fnUntraced(function* (handleId: HandleId) {
      const handle = yield* asked(store.handles.get(handleId));
      if (handle === undefined) {
        return yield* new ContactGone({ id: handleId });
      }
      const row = yield* locked(handle.contactId);
      const here = (yield* asked(store.handles.of(handle.contactId))).map(({ id }) => id);
      const alone = (yield* asked(store.joins.all(handle.contactId))).find(
        ({ handleIds }) => handleIds.includes(handleId) && handleIds.filter((id) => here.includes(id)).length === 1,
      );
      if (alone !== undefined) {
        return yield* Effect.flatMap(undone(alone.id), mustBeThere("contact"));
      }
      if (row.isMe) {
        return yield* invalid("You are signed in with it, so it is yours");
      }
      if (here.length < 2) {
        return yield* invalid("They have no other handle");
      }
      const made = yield* Effect.flatMap(asked(store.contacts.make), mustBeThere("contact"));
      yield* asked(store.handles.move([handleId], made));
      yield* asked(store.contacts.keep(made));
      return made;
    }),
  };
};
export type Joining = ReturnType<typeof makeJoining>;
