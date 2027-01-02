import { ask } from "@loft/database/Store";
import { NotFound, Rejected } from "@loft/domain/error";
import { Asked, Asker } from "@loft/plugin/server/Asker";
import type { Standing } from "@loft/plugin/server/Standing";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import type { ConnectionId, ShownConnection } from "../contract/Chat.ts";
import { ChatRpcs } from "../ChatRpcs.ts";
import type { ShownMessage } from "../ChatRpcs.ts";
import { placeNamed } from "../names.ts";
import { makeMeaning } from "./calling.ts";
import { Chats } from "./Chats.ts";
import { ChatStore } from "./ChatStore.ts";
import { sentAsOf } from "./sentAs.ts";
import type { Meant } from "./store/replies.ts";
import { threadAt } from "./store/ties.ts";

/** With who asks: a script may not say whose account the owner's is. */
export const Answered = ChatRpcs.middleware(Asked);

/** In days. */
const LATELY = 90;

const mustBePerson = (standing: Standing) =>
  standing === null
    ? Effect.void
    : new Rejected({ reason: { _tag: "Invalid" }, detail: "Only a person can do this, signed in to Loft." });

/** What the app is answered. */
export const handlers = Answered.toLayer(
  Effect.gen(function* () {
    const store = yield* ChatStore;
    const meaning = yield* makeMeaning();
    const { known: connections, statusOf, link, handing, groups, asksOf, knownIn } = yield* Chats;
    const find = Effect.fnUntraced(function* (id: ConnectionId) {
      const found = (yield* connections).find((one) => one.id === id);
      return found ?? (yield* new NotFound({ entity: "Service", id }));
    });
    return Answered.of({
      list: () =>
        Effect.gen(function* () {
          const owners = new Map((yield* ask(store.owners.all)).map((one) => [one.connectionId, one]));
          return yield* Effect.forEach(yield* connections, (connection) => {
            const { id, name, serviceName, zoneId } = connection;
            const owner = owners.get(id);
            const shown = {
              id,
              name,
              serviceName,
              zoneId,
              status: statusOf(id),
              owner: owner === undefined ? null : { userId: owner.userId, name: owner.name },
              hasGroups: connection.groups !== undefined,
            };
            return Effect.map(groups.unanswered(id), (newGroups): ShownConnection => ({ ...shown, newGroups }));
          });
        }),
      link: Effect.fnUntraced(function* ({ connectionId }) {
        const { standing } = yield* Asker;
        yield* mustBePerson(standing);
        const { linkWith } = yield* find(connectionId);
        const made = yield* link(connectionId);
        return { ...made, url: linkWith?.(made.code) ?? null };
      }),
      rules: Effect.fnUntraced(function* ({ connectionId }) {
        const rules = yield* ask(store.rules.of(connectionId));
        const threads = (yield* ask(store.ties.since(connectionId, LATELY))).map(({ channel, threadId }) => ({
          place: channel,
          threadId,
        }));
        return { rules, known: yield* knownIn(connectionId, "all"), threads: Arr.dedupeWith(threads, Equal.equals) };
      }),
      saveRule: Effect.fnUntraced(function* ({ connectionId, ...rule }) {
        const { standing } = yield* Asker;
        yield* mustBePerson(standing);
        yield* find(connectionId);
        yield* ask(store.rules.set(connectionId, rule));
        yield* groups.stir;
      }),
      listen: Effect.fnUntraced(function* ({ connectionId, place, to }) {
        const { standing } = yield* Asker;
        yield* mustBePerson(standing);
        yield* find(connectionId);
        yield* groups.listen(connectionId, place, to);
      }),
      replies: Effect.fnUntraced(function* ({ threadId }) {
        const here = yield* ask(store.ties.ofThread(threadId));
        const gone = yield* ask(store.moves.namesFrom(threadId));
        const all = yield* connections;
        const shown = ({ by, connectionId, place, messageId }: Meant): ShownMessage => ({
          by,
          url: all.find(({ id }) => id === connectionId)?.linkTo(threadAt(place), messageId) ?? null,
        });
        return {
          places: [
            ...here.map(({ name, called }) => ({ name, called, isGone: false })),
            ...gone
              .filter(({ name }) => here.every((one) => one.name !== name))
              .map(({ name, called }) => ({ name, called, isGone: true })),
          ],
          replies: (yield* ask(store.replies.shown(threadId))).map((reply) =>
            Object.assign(reply, {
              on: reply.on === null ? null : shown(reply.on),
              forwarded: reply.forwarded.map(shown),
            }),
          ),
          silences: yield* ask(store.replies.silences(threadId)),
          edited: (yield* ask(store.marks.changedIn(threadId))).map(({ tieId, heardId }) => sentAsOf(tieId, heardId)),
        };
      }),
      mentioned: Effect.fnUntraced(function* ({ threadId, place, id }) {
        const here = placeNamed(yield* ask(store.ties.ofThread(threadId)), place);
        const gone = here === undefined ? placeNamed(yield* ask(store.moves.namesFrom(threadId)), place) : undefined;
        const tie = gone === undefined ? here : yield* ask(store.ties.get(gone.tieId));
        const connection = (yield* connections).find((one) => one.id === tie?.connectionId);
        if (tie === undefined || connection === undefined) {
          return { name: id, who: null };
        }
        const { name, known } = yield* meaning(connection, { tie, place: tie.place }, id);
        return { name, who: known ?? null };
      }),
      asks: ({ threadId }) => asksOf(threadId),
      isHandedOn: ({ move }) => ask(store.moves.isLast(move)),
      takeBack: Effect.fnUntraced(function* ({ move }) {
        const { standing } = yield* Asker;
        yield* mustBePerson(standing);
        yield* handing.takeBack(move);
      }),
      unlink: ({ connectionId }) => ask(store.owners.remove(connectionId)),
    });
  }),
);
