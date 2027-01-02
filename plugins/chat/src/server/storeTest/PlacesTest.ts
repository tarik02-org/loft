import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import { AFTER, afterOf } from "../store/bundles.ts";
import { inRows } from "../store/channels.ts";
import { DAY, MOST_KNOWN, SECOND, about, now, ofPlace, saidAt } from "./TablesTest.ts";
import type { Store, StoreData } from "./TablesTest.ts";

export const makePlacesStores = ({
  asks,
  bundles,
  codes,
  groups,
  known,
  marks,
  messages,
  openings,
  owners,
  replies,
  reported,
  rules,
  ties,
  workspaces,
}: StoreData): Pick<
  Store,
  "asks" | "bundles" | "channels" | "groups" | "openings" | "owners" | "rules" | "workspaces"
> => ({
  asks: {
    open: Effect.sync(() => asks.where(({ isEnded }) => !isEnded)),
    get: (requestId, id) =>
      Effect.sync(() => {
        const found = asks.get(requestId);
        return found?.connectionId === id ? found : undefined;
      }),
    take: ({ requestId, connectionId, place }) =>
      Effect.map(now, (askedAt) => {
        const before = asks.get(requestId);
        const isTaken =
          before !== undefined &&
          (before.messageId !== null || before.isEnded || before.askedAt >= askedAt - 60 * SECOND);
        if (!isTaken) {
          asks.set(requestId, { requestId, connectionId, place, messageId: null, askedAt, isEnded: false });
        }
        return !isTaken;
      }),
    posted: (requestId, messageId) =>
      Effect.sync(() => {
        asks.change(
          (one) => one.requestId === requestId,
          () => ({ messageId }),
        );
      }),
    end: (requestId) =>
      Effect.sync(
        () =>
          asks.change(
            (one) => one.requestId === requestId && !one.isEnded,
            () => ({ isEnded: true }),
          ) > 0,
      ),
  },

  bundles: {
    add: (connectionId, place, message, minutes) =>
      Effect.map(now, (at) => {
        const key = ofPlace(connectionId, place);
        const before = bundles.get(key);
        const firstAt = saidAt(message);
        if (before === undefined) {
          const dueAt = at + minutes * 60 * SECOND;
          bundles.set(key, { connectionId, place, firstId: message.id, firstAt, dueAt, tries: 0 });
        } else if (before.firstId.startsWith(AFTER)) {
          const dueAt = at + minutes * 60 * SECOND;
          bundles.set(key, { ...before, firstId: message.id, firstAt: Math.min(firstAt, before.firstAt), dueAt });
        } else if (firstAt < before.firstAt) {
          bundles.set(key, { ...before, firstAt });
        }
      }),
    at: (connectionId, place) => Effect.sync(() => bundles.get(ofPlace(connectionId, place))),
    goesWith: ({ connectionId, place, firstId }, message, minutes) =>
      Effect.map(now, (at) => {
        const key = ofPlace(connectionId, place);
        const before = bundles.get(key);
        if (before?.firstId !== firstId) {
          return false;
        }
        const dueAt = at + minutes * 60 * SECOND;
        bundles.set(key, { ...before, firstId: afterOf(message), firstAt: saidAt(message), dueAt, tries: 0 });
        return true;
      }),
    due: Effect.map(now, (at) =>
      bundles.where(({ dueAt }) => dueAt <= at).toSorted((one, other) => one.dueAt - other.dueAt),
    ),
    end: (id, { place, firstId }) =>
      Effect.sync(
        () =>
          bundles.removeWhere((one) => one.connectionId === id && one.place === place && one.firstId === firstId) > 0,
      ),
    later: (id, place) =>
      Effect.map(now, (at) => {
        bundles.change(
          (one) => one.connectionId === id && one.place === place,
          ({ tries }) => ({ tries: tries + 1, dueAt: at + 60 * SECOND }),
        );
      }),
    nextAt: Effect.map(now, (at) => {
      const [next] = bundles.where(({ dueAt }) => dueAt > at).toSorted((one, other) => one.dueAt - other.dueAt);
      return next?.dueAt;
    }),
  },

  channels: {
    all: (id) =>
      Effect.sync(() => {
        const abouts = [...rules.where((one) => one.id === id), ...known.where((one) => one.id === id)];
        return [
          ...new Set([
            ...ties.where(({ connectionId }) => connectionId === id).map(({ channel }) => channel),
            ...abouts.flatMap((one) => (one.about._tag === "Place" ? [one.about.place] : [])),
          ]),
        ];
      }),
    rename: (id, renaming) =>
      Effect.sync(() => {
        const { from, to, aside, placeNow, messageNow, firstNow, eventNow, isOf } = inRows(renaming);
        const [newer] = ties.where((one) => one.connectionId === id && one.place === to && !one.isFirst);
        const its = ties
          .where((one) => one.connectionId === id && one.channel === from)
          .filter(
            ({ isFirst, threadId }) =>
              !isFirst ||
              ties.where((one) => one.isFirst && one.threadId === threadId && one.place === to).length === 0,
          )
          .filter(({ place, isFirst }) => newer === undefined || aside !== null || isFirst || place !== from);

        for (const tie of its) {
          const isWhole = tie.place === from && !tie.isFirst;
          if (isWhole && newer !== undefined && aside !== null) {
            ties.set(newer.id, { ...newer, place: aside });
          }
          ties.set(tie.id, {
            ...tie,
            place: placeNow(tie.place),
            channel: to,
            lastId: tie.lastId === "" ? "" : messageNow(tie.lastId),
            ...(isWhole && newer !== undefined ? { lastId: newer.lastId, lastAt: newer.lastAt } : {}),
          });
          marks.change(
            ({ tieId }) => tieId === tie.id,
            ({ messageId }) => ({ messageId: messageNow(messageId) }),
          );
          replies.change(
            ({ tieId }) => tieId === tie.id,
            ({ place, posted }) => ({
              place: place === null ? null : placeNow(place),
              posted: posted.map(messageNow),
            }),
          );
        }

        const bundle = bundles.get(ofPlace(id, from));
        if (bundle !== undefined) {
          const there = bundles.get(ofPlace(id, to)) ?? { ...bundle, place: to, firstId: firstNow(bundle.firstId) };
          bundles.set(ofPlace(id, to), { ...there, firstAt: Math.min(there.firstAt, bundle.firstAt) });
          bundles.remove(ofPlace(id, from));
        }

        const opening = openings.get(ofPlace(id, from));
        if (opening !== undefined) {
          openings.set(ofPlace(id, to), openings.get(ofPlace(id, to)) ?? opening);
          openings.remove(ofPlace(id, from));
        }

        for (const one of reported.where(({ connectionId, channel }) => connectionId === id && channel === from)) {
          const messageId = messageNow(one.messageId);
          reported.remove(`${ofPlace(id, from)} ${one.messageId}`);
          reported.set(`${ofPlace(id, to)} ${messageId}`, {
            ...one,
            channel: to,
            messageId,
            place: placeNow(one.place),
          });
        }

        messages.change(
          ({ connectionId, nextAt, event }) =>
            connectionId === id && nextAt !== undefined && event !== undefined && isOf(event),
          ({ event, version }) => ({ event: event && eventNow(event), version: version + 1 }),
        );
        known.removeWhere((one) => one.id === id && one.about._tag === "Place" && one.about.place === from);
      }),
  },

  groups: {
    of: (id) =>
      Effect.sync(() =>
        groups
          .where((one) => one.id === id)
          .toSorted((one, other) => one.name.localeCompare(other.name) || one.place.localeCompare(other.place))
          .map(({ place, name, messageId }) => ({ place, name, messageId })),
      ),
    isThere: (id, place, name) =>
      Effect.sync(() => {
        const before = groups.get(ofPlace(id, place)) ?? { id, place, messageId: null, askedAt: undefined };
        groups.set(ofPlace(id, place), { ...before, name });
      }),
    isGone: (id, place) => Effect.sync(() => void groups.remove(ofPlace(id, place))),
    takeAsking: (id, place) =>
      Effect.map(now, (askedAt) => {
        const isFree = (one: { readonly messageId: string | null; readonly askedAt: number | undefined }) =>
          one.messageId === null && (one.askedAt === undefined || one.askedAt < askedAt - 60 * SECOND);
        return (
          groups.change(
            (one) => one.id === id && one.place === place && isFree(one),
            () => ({ askedAt }),
          ) > 0
        );
      }),
    asked: (id, place, messageId) =>
      Effect.sync(() => {
        groups.change(
          (one) => one.id === id && one.place === place,
          () => ({ messageId }),
        );
      }),
    endAsking: (id, place) =>
      Effect.sync(
        () =>
          groups.change(
            (one) => one.id === id && one.place === place && one.messageId !== null,
            () => ({ messageId: null }),
          ) > 0,
      ),
  },

  openings: {
    add: (id, place, threadId) =>
      Effect.sync(() => {
        if (openings.get(ofPlace(id, place)) === undefined) {
          openings.set(ofPlace(id, place), { threadId });
        }
      }),
    at: (id, place) => Effect.sync(() => openings.get(ofPlace(id, place))?.threadId),
  },

  owners: {
    all: Effect.sync(() => owners.where()),
    of: (id) => Effect.sync(() => owners.get(id)),
    set: (connectionId, { userId, name }, direct) =>
      Effect.sync(() => {
        codes.remove(connectionId);
        owners.set(connectionId, { connectionId, userId, name, direct });
      }),
    setDirect: (id, userId, direct) =>
      Effect.sync(() => {
        owners.change(
          (one) => one.connectionId === id && one.userId === userId,
          () => ({ direct }),
        );
      }),
    remove: (id) => Effect.sync(() => void owners.remove(id)),
    setCode: (id, code, until) => Effect.sync(() => codes.set(id, { code, until, wrong: 0 })),
    lockCode: (id) =>
      Effect.map(now, (at) => {
        const found = codes.get(id);
        return found === undefined || found.until <= at ? undefined : { code: found.code, wrong: found.wrong };
      }),
    countWrong: (id) =>
      Effect.sync(() => {
        const found = codes.get(id);
        if (found !== undefined) {
          codes.set(id, { ...found, wrong: found.wrong + 1 });
        }
      }),
  },

  rules: {
    of: (id) =>
      Effect.sync(() => rules.where((one) => one.id === id).map(({ about: of, says }) => ({ about: of, says }))),
    set: (id, rule) =>
      Effect.sync(() => {
        const key = about(id, rule.about);
        if (Object.keys(rule.says).length === 0) {
          rules.remove(key);
        } else {
          rules.set(key, { id, about: rule.about, says: rule.says });
        }
      }),
    known: (id, scope) =>
      Effect.sync(() =>
        known
          .where((one) => one.id === id)
          .toReversed()
          .toSorted((one, other) => other.seenAt - one.seenAt)
          .slice(0, scope === "all" ? undefined : MOST_KNOWN)
          .map(({ about: of, name, kind }) => ({ about: of, name, kind })),
      ),
    know: (id, one) =>
      Effect.map(now, (seenAt) => {
        const key = about(id, one.about);
        const before = known.get(key);
        const isSame = before !== undefined && Equal.equals([before.name, before.kind], [one.name, one.kind]);
        if (!isSame || before.seenAt < seenAt - DAY) {
          known.set(key, { ...one, id, seenAt });
        }
      }),
  },

  workspaces: {
    lock: (id) =>
      Effect.sync(() => {
        const found = workspaces.get(id) ?? { projectId: null, inboxId: null };
        workspaces.set(id, found);
        return found;
      }),
    setProject: (id, projectId) =>
      Effect.sync(() => {
        const found = workspaces.get(id);
        if (found !== undefined) {
          workspaces.set(id, { ...found, projectId });
        }
      }),
    setInbox: (id, inboxId) =>
      Effect.sync(() => {
        const found = workspaces.get(id);
        if (found !== undefined) {
          workspaces.set(id, { ...found, inboxId });
        }
      }),
  },
});
