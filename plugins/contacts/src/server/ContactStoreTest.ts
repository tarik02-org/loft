import type { ThreadId } from "@loft/domain/Thread";
import type { Known } from "@loft/domain/Who";
import type { ZoneId } from "@loft/domain/Zone";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ContactId, HandleId, JoinId, ProposalId } from "../Contact.ts";
import type { How } from "../Contact.ts";
import type { Appearance } from "./appearances.ts";
import { ContactStore } from "./ContactStore.ts";
import type { ContactRow } from "./store/contacts.ts";
import type { HandleRow } from "./store/handles.ts";
import type { JoinRow } from "./store/joins.ts";
import type { ProposalRow } from "./store/proposals.ts";

interface Person extends ContactRow {
  readonly partOf: ContactId | null;
  readonly createdAt: number;
}
interface Account extends HandleRow {
  readonly seenAt: number;
  readonly mark?: string | undefined;
  readonly isAsked?: true;
}
interface CameUp {
  readonly threadId: ThreadId;
  readonly of: ContactId | HandleId;
  readonly how: How;
  readonly at: number;
}

/** Writes down who came up in a thread, as the projection does for what threads say. */
export class Meeting extends Context.Service<
  Meeting,
  { readonly meet: (threadId: ThreadId, all: ReadonlyArray<Appearance>, at: number) => Effect.Effect<void> }
>()("@loft/plugin-contacts/server/Meeting") {}

const LASTS = Duration.toMillis("90 days");
const HALF = Duration.toMillis("14 days");
const compare = (one: string, other: string) => (one < other ? -1 : one > other ? 1 : 0);
const together = (...zones: ReadonlyArray<ReadonlyArray<ZoneId>>) => [...new Set(zones.flat())].toSorted(compare);
const newest = <A extends { readonly at: number }>(all: ReadonlyArray<A>) =>
  all.toSorted((one, other) => other.at - one.at);
const keyOf = ({ service, place, id }: Known) => JSON.stringify([service, place, id]);
/** What `later` says counts, and what it leaves out stays. */
const both = (before: Known, later: Known): Known => Object.assign({}, before, later);

/** `ContactStore` in memory, for these threads with their zones. Of a transaction that fails, what it was given stays. */
export const contactStoreTest = (zoneOf: ReadonlyMap<ThreadId, ZoneId>) =>
  Layer.unwrap(
    Effect.sync(() => {
      let people: ReadonlyMap<ContactId, Person> = new Map();
      let accounts: ReadonlyMap<HandleId, Account> = new Map();
      let joins: ReadonlyArray<Omit<JoinRow, "contactId">> = [];
      let undone: ReadonlySet<JoinId> = new Set();
      let appeared: ReadonlyArray<CameUp> = [];
      let proposals: ReadonlyArray<ProposalRow> = [];
      const ids = new Map<string, ContactId>();

      /** That somebody will have, known before they are there. */
      const idFor = (who: Known) => {
        const id = ids.get(keyOf(who)) ?? ContactId.make(crypto.randomUUID());
        ids.set(keyOf(who), id);
        return id;
      };
      const rootOf = (id: ContactId): ContactId | undefined => {
        const one = people.get(id);
        return one === undefined || one.partOf === null ? one?.id : rootOf(one.partOf);
      };
      const rooted = (id: ContactId) => rootOf(id) ?? id;
      const handleOf = (who: Known) => [...accounts.values()].find((one) => keyOf(one.who) === keyOf(who));
      const setPerson = (id: ContactId, more: Partial<Person>) => {
        const one = people.get(id);
        people = one === undefined ? people : new Map(people).set(id, { ...one, ...more });
      };
      const add = (id: ContactId, createdAt: number, more: Partial<Person> = {}) => {
        const plain = { id, name: null, note: "", isMe: false, isBot: null, isKept: false, partOf: null, createdAt };
        people = people.has(id) ? people : new Map(people).set(id, { ...plain, ...more });
      };
      const setAccount = (id: HandleId, more: Partial<Account>) => {
        const one = accounts.get(id);
        accounts = one === undefined ? accounts : new Map(accounts).set(id, { ...one, ...more });
      };
      /** Who it was of whom something says that they came up. */
      const contactOf = ({ of }: CameUp): ContactId =>
        rooted(accounts.get(HandleId.make(of))?.contactId ?? ContactId.make(of));
      const cameUpAs = (id: HandleId) => appeared.filter(({ of }) => of === id);
      const rowOf = ({ id, contactId, who, zoneIds }: Account): HandleRow => ({
        id,
        contactId,
        who,
        zoneIds: together(
          zoneIds,
          cameUpAs(id).flatMap(({ threadId }) => zoneOf.get(threadId) ?? []),
        ),
      });
      const handles = (isIt: (one: Account) => boolean) =>
        Effect.sync(() =>
          [...accounts.values()]
            .filter(isIt)
            .toSorted((one, other) => other.seenAt - one.seenAt || compare(one.id, other.id))
            .map(rowOf),
        );
      const contacts = (isIt: (one: Person) => boolean) =>
        Effect.sync(() =>
          [...people.values()]
            .filter((one) => one.partOf === null && isIt(one))
            .toSorted((one, other) => compare(one.id, other.id))
            .map(({ id, name, note, isMe, isBot, isKept }): ContactRow => ({ id, name, note, isMe, isBot, isKept })),
        );
      /** With all that is a part of them, and all that is said of any of these. */
      const remove = (id: ContactId) => {
        const gone = new Set<string>([...people.keys()].filter((one) => one === id || rootOf(one) === id));
        accounts = new Map([...accounts].filter(([, { contactId }]) => !gone.has(contactId)));
        appeared = appeared.filter(
          ({ of }) => accounts.has(HandleId.make(of)) || (people.has(ContactId.make(of)) && !gone.has(of)),
        );
        joins = joins.filter(({ intoId, joinedId }) => !gone.has(intoId) && !gone.has(joinedId));
        proposals = proposals.filter(
          ({ contactId, about }) => !gone.has(contactId) && !(about._tag === "Same" && gone.has(about.otherId)),
        );
        people = new Map([...people].filter(([one]) => !gone.has(one)));
      };

      const store = Layer.succeed(ContactStore, {
        appeared: {
          uses: Effect.map(Clock.currentTimeMillis, (now) =>
            [...Map.groupBy(appeared, (one) => `${contactOf(one)} ${zoneOf.get(one.threadId)}`).values()].flatMap(
              (all) =>
                newest(all)
                  .slice(0, 1)
                  .flatMap((last) => {
                    const zoneId = zoneOf.get(last.threadId);
                    const weight = all.reduce(
                      (sum, { how, at }) => sum + (how === "seen" ? 0 : 0.5 ** ((now - at) / HALF)),
                      0,
                    );
                    return zoneId === undefined ? [] : [{ contactId: contactOf(last), zoneId, weight, at: last.at }];
                  }),
            ),
          ),
          cameUp: (contactId) =>
            Effect.sync(() =>
              newest(
                [
                  ...Map.groupBy(
                    appeared.filter((one) => contactOf(one) === contactId),
                    ({ threadId }) => threadId,
                  ).values(),
                ].flatMap((all) => newest(all).slice(0, 1)),
              ).map(({ threadId, how, at }) => ({ threadId, how, at })),
            ),
          hasWriter: (threadId) =>
            Effect.sync(() => appeared.some((one) => one.threadId === threadId && one.how === "wrote")),
        },
        contacts: {
          all: contacts(() => true),
          lock: (wanted) => contacts(({ id }) => wanted.includes(id)),
          rootOf: (id) => Effect.sync(() => rootOf(id)),
          partsOf: (id) => Effect.sync(() => [...people.keys()].filter((one) => one !== id && rootOf(one) === id)),
          me: Effect.map(Clock.currentTimeMillis, (now) => {
            const before = [...people.values()].find(({ isMe }) => isMe)?.id;
            const id = before ?? ContactId.make(crypto.randomUUID());
            add(id, now, { isMe: true, isKept: true });
            return id;
          }),
          make: Effect.map(Clock.currentTimeMillis, (now): ContactId | undefined => {
            const id = ContactId.make(crypto.randomUUID());
            add(id, now);
            return id;
          }),
          keep: (id) => Effect.sync(() => setPerson(id, { isKept: true })),
          save: ({ id, name, note, isBot }) => Effect.sync(() => setPerson(id, { name, note, isBot, isKept: true })),
          setPartOf: (id, partOf) => Effect.sync(() => setPerson(id, { partOf })),
          remove: (id) =>
            Effect.sync(() => {
              if (people.get(id)?.isMe === false) {
                remove(id);
              }
            }),
          forgetUnkept: Effect.map(Clock.currentTimeMillis, (now) => {
            const isOld = (at: number) => at < now - LASTS;
            for (const { id, name, note, isMe, isKept, partOf, createdAt } of people.values()) {
              const seen = [...accounts.values()].flatMap((one) => (one.contactId === id ? cameUpAs(one.id) : []));
              const isPlain = !isKept && !isMe && name === null && note === "" && partOf === null && isOld(createdAt);
              const isSpokenOf =
                [...people.values()].some((one) => one.partOf === id) ||
                appeared.some(({ of }) => of === id) ||
                proposals.some(
                  ({ state, contactId, about }) =>
                    state === "open" && (contactId === id || (about._tag === "Same" && about.otherId === id)),
                );
              const isUsed =
                seen.some(({ how, at }) => how !== "seen" || !isOld(at)) ||
                new Set(seen.map(({ threadId }) => threadId)).size > 1;
              if (isPlain && !isSpokenOf && !isUsed) {
                remove(id);
              }
            }
          }),
        },
        handles: {
          all: handles(() => true),
          of: (id) => handles(({ contactId }) => contactId === id),
          get: (id) =>
            Effect.map(
              handles((one) => one.id === id),
              ([one]) => one,
            ),
          idsOf: (all) =>
            Effect.sync(() => all.map((who) => handleOf(who)?.contactId ?? rootOf(idFor(who)) ?? idFor(who))),
          know: (who, contactId, zoneIds) =>
            Effect.map(Clock.currentTimeMillis, (seenAt) => {
              add(contactId, seenAt);
              const { id, ...before } = handleOf(who) ?? {
                id: HandleId.make(crypto.randomUUID()),
                contactId,
                who,
                zoneIds,
              };
              const now = {
                ...before,
                id,
                seenAt,
                who: both(before.who, who),
                zoneIds: together(before.zoneIds, zoneIds),
              };
              accounts = new Map(accounts).set(id, now);
            }),
          move: (moved, contactId) => Effect.sync(() => moved.forEach((id) => setAccount(id, { contactId }))),
          unaskedAddresses: (most) =>
            Effect.map(
              handles(
                ({ id, contactId, who, isAsked }) =>
                  isAsked !== true &&
                  who.isBot !== true &&
                  (people.get(contactId)?.isKept === true || cameUpAs(id).some(({ how }) => how !== "seen")),
              ),
              (found) => found.slice(0, most),
            ),
          noteAddress: (id, mark) => Effect.sync(() => setAccount(id, { mark, isAsked: true })),
          sameAddress: (id) =>
            Effect.sync(() => {
              const { mark, contactId, who } = accounts.get(id) ?? {};
              const same = [...accounts.values()].filter(
                (one) =>
                  mark !== undefined &&
                  one.mark === mark &&
                  one.contactId !== contactId &&
                  (one.who.service !== who?.service || one.who.place !== who.place),
              );
              return [...new Set(same.map((one) => one.contactId))];
            }),
        },
        joins: {
          all: (contactId) =>
            Effect.sync(() =>
              newest(joins).flatMap((join) => {
                const root = rootOf(join.intoId);
                return root === undefined || undone.has(join.id) || (contactId !== undefined && contactId !== root)
                  ? []
                  : [{ ...join, contactId: root }];
              }),
            ),
          add: (join) =>
            Effect.map(Clock.currentTimeMillis, (at) => {
              joins = [{ ...join, id: JoinId.make(crypto.randomUUID()), at }, ...joins];
            }),
          wereOne: (joined, into) =>
            Effect.sync(() => joins.some(({ joinedId, intoId }) => joinedId === joined && intoId === into)),
          end: (id) =>
            Effect.sync(() => {
              undone = new Set([...undone, id]);
            }),
        },
        proposals: {
          all: (state) =>
            Effect.sync(() =>
              proposals
                .filter((one) => state === undefined || one.state === state)
                .map((one) =>
                  Object.assign({}, one, {
                    contactId: rooted(one.contactId),
                    about: one.about._tag === "Same" ? { ...one.about, otherId: rooted(one.about.otherId) } : one.about,
                  }),
                ),
            ),
          add: (proposal) =>
            Effect.map(Clock.currentTimeMillis, (at) => {
              proposals = [...proposals, { ...proposal, id: ProposalId.make(crypto.randomUUID()), state: "open", at }];
            }),
          decide: (id, state) =>
            Effect.sync(() => {
              const isOpen = proposals.some((one) => one.id === id && one.state === "open");
              proposals = proposals.map((one) => (isOpen && one.id === id ? Object.assign({}, one, { state }) : one));
              return isOpen;
            }),
        },
      });

      const meeting = Layer.succeed(Meeting, {
        meet: (threadId, all, at) =>
          Effect.map(Clock.currentTimeMillis, (now) => {
            for (const one of all) {
              if (one.how === "named") {
                appeared = people.has(one.contactId)
                  ? [...appeared, { threadId, of: one.contactId, how: one.how, at }]
                  : appeared;
                continue;
              }
              const { how, who } = one;
              const known = handleOf(who);
              if (
                known === undefined &&
                at < now - LASTS &&
                all.every((other) => other.how === "named" || other.how === "seen" || keyOf(other.who) !== keyOf(who))
              ) {
                // Who was only seen long ago has gone by now, and does not come back.
                continue;
              }
              const contactId = known?.contactId ?? idFor(who);
              add(contactId, at);
              const id = known?.id ?? HandleId.make(crypto.randomUUID());
              const zone = zoneOf.get(threadId);
              const isLater = known === undefined || at >= known.seenAt;
              accounts = new Map(accounts).set(id, {
                ...known,
                id,
                contactId,
                seenAt: Math.max(at, known?.seenAt ?? at),
                who: known === undefined ? who : isLater ? both(known.who, who) : both(who, known.who),
                zoneIds: together(known?.zoneIds ?? [], zone === undefined ? [] : [zone]),
              });
              appeared = [...appeared, { threadId, of: id, how, at }];
            }
          }),
      });
      return Layer.merge(store, meeting);
    }),
  );
