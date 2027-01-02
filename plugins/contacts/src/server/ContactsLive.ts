import { asked, makeAtomically } from "@loft/database/Store";
import { mustBeThere } from "@loft/database/statements";
import type { ZoneId } from "@loft/domain/Zone";
import { evidentSecret } from "@loft/domain/evidentSecret";
import type { Known } from "@loft/domain/Who";
import type { ProjectId } from "@loft/domain/Project";
import { People } from "@loft/plugin/server/People";
import { Projects } from "@loft/plugin/server/Projects";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ContactGone, LONGEST_NAME, LONGEST_NOTE, doServicesSay } from "../Contact.ts";
import type { ContactLine, ContactId, HandleId, JoinId, SaveContact } from "../Contact.ts";
import { ContactStore } from "./ContactStore.ts";
import { Contacts } from "./Contacts.ts";
import { assembled } from "./assembling.ts";
import type { For } from "./assembling.ts";
import { quietly } from "./discreetly.ts";
import { invalid } from "./invalid.ts";
import { makeJoining } from "./joining.ts";
import { makeMatching } from "./matching.ts";
import { makeProposing } from "./proposing.ts";

const AT_ONCE = 4;

export const makeContacts = Effect.fn("makeContacts")(function* () {
  const store = yield* ContactStore;
  const people = yield* People;
  const projects = yield* Projects;
  const atomically = yield* makeAtomically();
  const joining = makeJoining(store);
  const { mustBe, locked, joined, undone, separated } = joining;

  const kept = Effect.gen(function* () {
    const [contacts, handles, uses] = yield* asked(
      Effect.all([store.contacts.all, store.handles.all, store.appeared.uses]),
    );
    return { contacts, handles, uses, services: yield* people.services };
  });
  const listed = (to: For) => quietly(Effect.map(kept, (all) => assembled(all, to)));
  const { joinByAddress, meetMyself } = yield* makeMatching(store, joining);
  const { propose, proposals, decide } = yield* makeProposing(store, joining, listed("person"));

  const nameNow = Effect.fnUntraced(function* ({ handles }: ContactLine, zoneId: ZoneId | null | undefined) {
    for (const { who, zoneIds } of handles) {
      for (const zone of zoneId === undefined ? zoneIds : zoneId === null ? [] : [zoneId]) {
        const known = yield* people.lookUp(who, [zone]);
        const name = known?.name ?? known?.handle;
        if (name !== undefined) {
          return name;
        }
      }
    }
    return undefined;
  });

  const list = Effect.fn("Contacts.list")((to: For) => listed(to));

  const linesInContacts = Effect.fn("Contacts.lines")(function* (ids: ReadonlyArray<ContactId>, to: For) {
    const all = yield* kept;
    const [here, anywhere] = [assembled(all, to), assembled(all, "person")].map(
      (lines) => new Map(lines.map((line) => [line.id, line])),
    );
    return ids.flatMap((id) => {
      const line = here?.get(id) ?? anywhere?.get(id);
      return line === undefined ? [] : [{ line, isHere: here?.has(id) === true }];
    });
  }, quietly);

  const get = Effect.fn("Contacts.get")(function* (wanted: ContactId) {
    const id = yield* mustBe(wanted);
    const all = yield* kept;
    const line = assembled(all, "person").find((one) => one.id === id);
    const row = all.contacts.find((one) => one.id === id);
    if (line === undefined || row === undefined) {
      return yield* new ContactGone({ id });
    }
    const [joins, cameUp, parts] = yield* asked(
      Effect.all([store.joins.all(id), store.appeared.cameUp(id), store.contacts.partsOf(id)]),
    );
    return {
      ...line,
      ownName: row.name,
      isBotSaid: row.isBot,
      parts,
      joins: joins.map(({ id: joinId, by, handleIds, at }) => ({
        id: joinId,
        by,
        handles: line.handles.filter((handle) => handleIds.includes(handle.id)),
        at,
      })),
      cameUp,
    };
  }, quietly);

  const rootOf = Effect.fn("Contacts.rootOf")((id: ContactId) => quietly(asked(store.contacts.rootOf(id))));

  const idsOf = Effect.fn("Contacts.idsOf")((known: ReadonlyArray<Known>) =>
    quietly(asked(store.handles.idsOf(known))),
  );

  const names = Effect.fn("Contacts.names")(function* (lines: ReadonlyArray<ContactLine>, zoneId?: ZoneId | null) {
    const found = yield* Effect.forEach(
      lines.filter(({ name }) => name === null),
      (line) => Effect.map(nameNow(line, zoneId), (name) => [line.id, name] as const),
      { concurrency: AT_ONCE },
    );
    return new Map(found.flatMap(([id, name]) => (name === undefined ? [] : [[id, name] as const])));
  });

  const forProject = Effect.fn("Contacts.forProject")(function* (id: ProjectId) {
    const project = (yield* projects.list).find((one) => one.id === id);
    return { zoneId: project?.zoneId ?? null } satisfies For;
  });

  const bring = Effect.fn("Contacts.bring")(function* (who: Known, zoneId: ZoneId) {
    const known = yield* people.toKeep(who);
    return yield* Effect.gen(function* () {
      const [id] = yield* asked(store.handles.idsOf([known]));
      const contactId = yield* mustBeThere("contact")(id);
      yield* asked(store.handles.know(known, contactId, [zoneId]));
      yield* asked(store.contacts.keep(contactId));
      return contactId;
    }).pipe(atomically);
  }, quietly);

  const save = Effect.fn("Contacts.save")(function* ({ contactId, name: written, note, isBotSaid }: SaveContact) {
    const name = written.trim();
    const secret = evidentSecret(note) ?? evidentSecret(name);
    if (name.length > LONGEST_NAME || note.length > LONGEST_NOTE) {
      return yield* invalid(`A name has up to ${LONGEST_NAME} characters, and a note up to ${LONGEST_NOTE}`);
    }
    if (secret !== undefined) {
      return yield* invalid(`There is a secret in it: ${secret}. Agents read this. Keep it in the keychain instead`);
    }
    return yield* Effect.gen(function* () {
      const row = yield* locked(yield* mustBe(contactId));
      if (row.isMe && isBotSaid === true) {
        return yield* invalid("This is you");
      }
      const isSaid = doServicesSay(yield* asked(store.handles.of(row.id)));
      yield* asked(
        store.contacts.save({
          id: row.id,
          name: name === "" ? null : name,
          note: note.trim(),
          isBot: isSaid ? null : isBotSaid,
        }),
      );
    }).pipe(atomically);
  }, quietly);

  const join = Effect.fn("Contacts.join")(function* (one: ContactId, other: ContactId) {
    return yield* atomically(joined(one, other, "person"));
  }, quietly);

  const undoJoin = Effect.fn("Contacts.undoJoin")(function* (id: JoinId) {
    yield* atomically(undone(id));
  }, quietly);

  const separate = Effect.fn("Contacts.separate")(function* (id: HandleId) {
    return yield* atomically(separated(id));
  }, quietly);

  const remove = Effect.fn("Contacts.remove")(function* (id: ContactId) {
    const [row] = yield* asked(store.contacts.lock([id]));
    if (row?.isMe === true) {
      return yield* invalid("This is you");
    }
    yield* asked(store.contacts.remove(id));
    return undefined;
  }, quietly);

  const forgetUnkept = quietly(Effect.asVoid(asked(store.contacts.forgetUnkept)));

  return Contacts.of({
    joinByAddress,
    meetMyself,
    propose,
    proposals,
    decide,
    list,
    lines: linesInContacts,
    get,
    rootOf,
    idsOf,
    names,
    forProject,
    bring,
    save,
    join,
    undoJoin,
    separate,
    remove,
    forgetUnkept,
  });
});

export const ContactsLive = Layer.effect(Contacts, makeContacts());
