import { Rejected } from "@loft/domain/error";
import { People } from "@loft/plugin/server/People";
import * as Effect from "effect/Effect";

import { ContactRpcs } from "../ContactRpcs.ts";
import { Contacts } from "./Contacts.ts";

/** What the app is answered. */
export const handlers = ContactRpcs.toLayer(
  Effect.gen(function* () {
    const contacts = yield* Contacts;
    const people = yield* People;
    return ContactRpcs.of({
      list: () => contacts.list("person"),
      offered: ({ zoneId }) => contacts.list({ zoneId }),
      get: ({ contactId }) => contacts.get(contactId),
      names: Effect.fnUntraced(function* ({ contactIds }) {
        const wanted = new Set(contactIds);
        const lines = (yield* contacts.list("person")).filter(({ id }) => wanted.has(id));
        return [...(yield* contacts.names(lines))].map(([id, name]) => ({ id, name }));
      }),
      places: ({ zoneId }) => people.places([zoneId]),
      search: Effect.fnUntraced(function* ({ zoneId, words, ...at }) {
        const found = yield* people
          .search(at, words, [zoneId])
          .pipe(
            Effect.catchTag("PeopleProblem", ({ detail }) => new Rejected({ reason: { _tag: "Unavailable" }, detail })),
          );
        const ids = yield* contacts.idsOf(found);
        const serviceName = (yield* people.services).get(at.service) ?? at.service;
        return found.flatMap((who, index) => {
          const id = ids[index];
          return id === undefined ? [] : [{ id, who, serviceName }];
        });
      }),
      bring: ({ who, zoneId }) => contacts.bring(who, zoneId),
      save: (contact) => contacts.save(contact),
      join: ({ contactId, into }) => contacts.join(contactId, into),
      undoJoin: ({ joinId }) => contacts.undoJoin(joinId),
      separate: ({ handleId }) => contacts.separate(handleId),
      proposals: () => contacts.proposals,
      decide: (decided) => contacts.decide(decided),
      remove: ({ contactId }) => contacts.remove(contactId),
    });
  }),
);
