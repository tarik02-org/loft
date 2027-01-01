import * as Effect from "effect/Effect";

import { KNOWN_DAYS } from "../store/messages.ts";
import { ReplyId, TOLD_DAYS } from "../store/replies.ts";
import type { PendingReply } from "../store/replies.ts";
import { TieId } from "../store/ties.ts";
import { DAY, SECOND, isUnfinished, newId, now, ofPlace, ofReaction, refuse, saidAt } from "./TablesTest.ts";
import type { ReplyRow, Store, StoreData } from "./TablesTest.ts";

export const makeConversationStores = ({
  asks,
  marks,
  reactions,
  replies,
  reports,
  silences,
  talks,
  ties,
  written,
  lastFirst,
  tieOf,
  isSentTo,
  markOf,
  meantBy,
}: StoreData): Pick<Store, "reactions" | "replies" | "talks" | "ties" | "written"> => ({
  reactions: {
    add: (one, more) =>
      Effect.map(now, (madeAt) => {
        if (reactions.get(ofReaction(one)) === undefined) {
          reactions.set(ofReaction(one), { ...one, ...more, madeAt });
        }
      }),
    remove: (one) => Effect.sync(() => void reactions.remove(ofReaction(one))),
    ofThread: (id) =>
      Effect.sync(() =>
        reactions
          .where(({ replyId }) => replies.get(replyId)?.threadId === id)
          .toSorted((one, other) => one.madeAt - other.madeAt)
          .map(({ replyId, messageId, emoji, name, words }) => ({
            replyId,
            messageId,
            emoji,
            name,
            words,
            called: tieOf(replies.get(replyId)?.tieId ?? null)?.called ?? "",
          })),
      ),
  },

  replies: {
    add: ({ text, reason, begins = "", ...one }) =>
      Effect.map(now, (madeAt) => {
        const id = ReplyId.make(newId());
        replies.set(id, {
          ...one,
          id,
          text,
          reason,
          posted: [],
          isAnswer: one.answers?.isSure ?? false,
          madeAt,
          begins,
          isTold: false,
        });
        return id;
      }),
    posted: (id, messageIds) =>
      Effect.sync(() => {
        replies.change(
          (one) => one.id === id,
          () => ({ posted: [...messageIds] }),
        );
      }),
    isAnswerIn: (id, place) =>
      Effect.sync(() => {
        replies.change(
          (one) => one.id === id,
          () => ({ isAnswer: true, place }),
        );
      }),
    became: (id, { state, position, text, reason, begins = "" }) =>
      Effect.sync(() => {
        replies.change(
          (one) => one.id === id,
          () => ({ state, position, text, reason, begins }),
        );
      }),
    ends: (id, reason) =>
      Effect.sync(() => {
        replies.change(
          (one) => one.id === id,
          () => ({ state: reason === null ? "sent" : "failed", reason: reason ?? undefined, text: undefined }),
        );
      }),
    gone: (id) =>
      Effect.sync(() => {
        replies.change(
          (one) => one.id === id,
          () => ({ state: "gone" }),
        );
      }),
    startOver: (id) =>
      Effect.sync(() => {
        replies.change(
          (one) => one.threadId === id && one.state === "writing",
          () => ({ state: "gone" }),
        );
      }),
    remove: (id) => Effect.sync(() => void replies.remove(id)),
    pending: (id) =>
      Effect.sync(() =>
        replies
          .where((one) => one.threadId === id && (one.state === "waiting" || one.state === "gone"))
          .toSorted((one, other) => Number(one.state !== "gone") - Number(other.state !== "gone"))
          .flatMap((one): ReadonlyArray<PendingReply> => {
            const mark = one.answers === undefined ? undefined : marks.get(one.answers.mark.id);
            return one.tieId === null || one.place === null
              ? []
              : [
                  {
                    id: one.id,
                    tieId: one.tieId,
                    place: one.place,
                    isGone: one.state === "gone",
                    text: one.text ?? "",
                    posted: one.posted,
                    answers:
                      mark === undefined
                        ? null
                        : { mark: markOf(mark), isSure: one.isAnswer, quote: one.answers?.quote ?? null },
                    forwards:
                      one.forwards?.flatMap((forwarded) => {
                        const found = marks.get(forwarded.id);
                        return found === undefined ? [] : [markOf(found)];
                      }) ?? null,
                    reaction: one.reaction ?? null,
                  },
                ];
          }),
      ),
    giveUp: (reason) =>
      Effect.map(now, (at) => {
        const isLate = ({ state, madeAt }: ReplyRow) => state === "waiting" && madeAt < at - TOLD_DAYS * DAY;
        const late = replies.where(isLate);
        replies.change(isLate, () => ({ state: "failed", reason, text: undefined }));
        return late.flatMap(({ id, threadId, tieId }) => (tieId === null ? [] : [{ id, threadId, tieId }]));
      }),
    shown: (id) =>
      Effect.sync(() => {
        const last = new Map<string, ReplyRow & { readonly position: number }>();
        for (const one of replies.where(({ threadId, state }) => threadId === id && state !== "gone")) {
          const { position, nth } = one;
          if (position !== null) {
            last.set(`${position} ${nth}`, { ...one, position });
          }
        }
        return [...last.values()]
          .toSorted((one, other) => one.position - other.position || one.nth - other.nth)
          .flatMap(({ position, nth, state, reason, isAnswer, answers, forwards }) =>
            state === "gone"
              ? []
              : [
                  {
                    position,
                    nth,
                    state,
                    reason: reason ?? null,
                    on: (isAnswer ? meantBy(answers?.mark.id)[0] : undefined) ?? null,
                    forwarded: (forwards ?? []).flatMap((mark) => meantBy(mark.id)),
                  },
                ],
          );
      }),
    withPosted: (id, place, messageId) =>
      Effect.sync(() =>
        replies
          .where(({ posted }) => posted.includes(messageId))
          .flatMap(({ id: replyId, place: at, tieId }) => {
            const tie = tieOf(tieId);
            return at !== null && tie?.connectionId === id && [tie.place, tie.channel, at].includes(place)
              ? [{ id: replyId, place: at }]
              : [];
          })
          .at(0),
      ),
    tellOthers: (id, channel, own) =>
      Effect.sync(() => {
        const isThere = isSentTo(id, channel);
        const found = replies.where((one) => isThere(one) && !one.isTold && one.threadId !== own);
        const ids = new Set(found.map((one) => one.id));
        replies.change(
          (one) => ids.has(one.id),
          () => ({ isTold: true }),
        );
        return found.map(({ threadId, madeAt: at, begins }) => ({ threadId, at, begins }));
      }),
    hasSentTo: (id, channel, threadId) =>
      Effect.sync(() => replies.where((one) => one.threadId === threadId).some(isSentTo(id, channel))),
    silences: (id) => Effect.sync(() => silences.where(({ threadId }) => threadId === id).map(({ sentAs }) => sentAs)),
    addSilence: (threadId, sentAs) => Effect.sync(() => silences.set(`${threadId} ${sentAs}`, { threadId, sentAs })),
  },

  talks: {
    add: (id, cursor) =>
      Effect.sync(() => {
        if (talks.get(id) === undefined) {
          talks.set(id, { cursor, turn: null, by: undefined, until: undefined });
        }
      }),
    get: (id) =>
      Effect.sync(() => {
        const found = talks.get(id);
        return found === undefined ? undefined : { cursor: found.cursor, turn: found.turn };
      }),
    untold: (all) =>
      Effect.map(now, (at) => {
        const soon = at - TOLD_DAYS * DAY;
        const threads = new Set([
          ...ties.where().map(({ threadId }) => threadId),
          ...replies.where().map(({ threadId }) => threadId),
        ]);
        return [...threads].flatMap((threadId) => {
          const talk = talks.get(threadId);
          const its = ties.where((one) => one.threadId === threadId);
          const open = replies.where((one) => one.threadId === threadId && isUnfinished(one));
          const isWanted =
            its.some(
              ({ awaited, owes, isWriting, lastAt }) =>
                lastAt > soon && (all || awaited !== null || owes !== null || isWriting),
            ) || open.some(({ madeAt }) => madeAt > soon);
          const isFree = talk !== undefined && (talk.until === undefined || talk.until < at);
          const others = open.flatMap(({ tieId }) => tieOf(tieId) ?? []);
          return isFree && isWanted
            ? [{ threadId, connections: [...new Set([...its, ...others].map(({ connectionId }) => connectionId))] }]
            : [];
        });
      }),
    takeOn: (id, by) =>
      Effect.map(now, (at) => {
        const found = talks.get(id);
        const isFree = found !== undefined && (found.until === undefined || found.until < at || found.by === by);
        if (isFree) {
          talks.set(id, { ...found, by, until: at + 30 * SECOND });
        }
        return isFree;
      }),
    leave: (id, by) =>
      Effect.sync(() => {
        const found = talks.get(id);
        if (found?.by === by) {
          talks.set(id, { ...found, until: undefined });
        }
      }),
    told: (id, cursor, { ordinal, hasPerson, lastSentAs, isPersonsWork }) =>
      Effect.sync(() => {
        const found = talks.get(id);
        if (found !== undefined) {
          talks.set(id, {
            ...found,
            cursor,
            turn: { ordinal, hasPerson, lastSentAs, ...(isPersonsWork === undefined ? {} : { isPersonsWork }) },
          });
        }
      }),
  },

  ties: {
    get: (id) => Effect.sync(() => lastFirst(ties.where((one) => one.id === id))[0]),
    at: (id, place) =>
      Effect.sync(
        () => lastFirst(ties.where((one) => one.connectionId === id && one.place === place && !one.isFirst))[0],
      ),
    hasReport: (id) => Effect.sync(() => reports.where(({ threadId }) => threadId === id).length > 0),
    ofThread: (id) => Effect.sync(() => lastFirst(ties.where((one) => one.threadId === id))),
    some: (ids) => Effect.sync(() => lastFirst(ties.where((one) => ids.includes(one.id)))),
    since: (id, days) =>
      Effect.map(now, (at) =>
        lastFirst(ties.where((one) => one.connectionId === id && !one.isFirst && one.lastAt > at - days * DAY)),
      ),
    newId: Effect.sync(() => TieId.make(newId())),
    add: (id, one, message) =>
      Effect.sync(() => {
        refuse(
          ties.where(
            ({ connectionId, place, isFirst }) => !isFirst && connectionId === one.connectionId && place === one.place,
          ).length > 0,
          "place",
        );
        refuse(ties.where(({ threadId, name }) => threadId === one.threadId && name === one.name).length > 0, "name");
        ties.set(id, {
          ...one,
          id,
          awaited: null,
          reached: null,
          unread: [],
          owes: null,
          owesTurn: null,
          paid: null,
          isWriting: false,
          lastId: message.id,
          isFirst: false,
          lastAt: saidAt(message),
        });
      }),
    addFirst: ({ connectionId, channel, threadId, name, called }) =>
      Effect.map(now, (lastAt) => {
        const its = ties.where((one) => one.threadId === threadId);
        const isKnown = its.some(
          (one) => one.name === name || (one.isFirst && one.connectionId === connectionId && one.place === channel),
        );
        if (isKnown) {
          return;
        }
        const id = TieId.make(newId());
        ties.set(id, {
          id,
          connectionId,
          place: channel,
          channel,
          threadId,
          name,
          called,
          awaited: null,
          reached: null,
          unread: [],
          owes: null,
          owesTurn: null,
          paid: null,
          isWriting: false,
          lastId: "",
          isFirst: true,
          lastAt,
        });
      }),
    readUpTo: (id, message) =>
      Effect.sync(() => {
        ties.change(
          (one) => one.id === id && one.lastAt <= saidAt(message),
          () => ({ lastId: message.id, lastAt: saidAt(message) }),
        );
      }),
    move: (id, { threadId, name }) =>
      Effect.sync(() => {
        refuse(ties.where((one) => one.id !== id && one.threadId === threadId && one.name === name).length > 0, "name");
        ties.change(
          (one) => one.id === id,
          () => ({ threadId, name, awaited: null, reached: null, unread: [], owes: null }),
        );
      }),
    lock: (id) => Effect.sync(() => lastFirst(ties.where((one) => one.id === id))[0]),
    awaits: (id, awaited, message) =>
      Effect.sync(() => {
        const at = saidAt(message);
        ties.change(
          (one) => one.id === id,
          ({ unread, lastId, lastAt }) => ({
            awaited,
            unread: [...unread.filter((one) => one !== awaited), awaited],
            lastId: lastAt <= at ? message.id : lastId,
            lastAt: Math.max(lastAt, at),
          }),
        );
      }),
    reached: (id, reached, owesTurn) =>
      Effect.sync(() => {
        ties.change(
          (one) => one.id === id,
          ({ unread }) => ({ reached, unread: unread.filter((one) => one !== reached), owes: "answer", owesTurn }),
        );
      }),
    answered: (id, sentAs) =>
      Effect.sync(
        () =>
          ties.change(
            (one) => one.id === id && one.awaited === sentAs,
            () => ({ awaited: null, unread: [] }),
          ) > 0,
      ),
    withdrawn: (id, sentAs) =>
      Effect.sync(() => {
        ties.change(
          (one) => one.id === id,
          ({ awaited, unread }) => {
            const others = unread.filter((one) => one !== sentAs);
            return { unread: others, awaited: awaited === sentAs ? (others.at(-1) ?? null) : awaited };
          },
        );
      }),
    owes: (id, owes, owesTurn) =>
      Effect.sync(() => {
        ties.change(
          (one) => one.id === id,
          () => ({ owes, owesTurn }),
        );
      }),
    pays: (id, owesTurn) =>
      Effect.sync(() => {
        ties.change(
          (one) => one.id === id,
          ({ reached }) => ({ owes: null, owesTurn, paid: reached }),
        );
      }),
    writing: (id) =>
      Effect.sync(() => {
        ties.change(
          (one) => one.id === id,
          () => ({ isWriting: true }),
        );
      }),
    settled: (id) =>
      Effect.sync(() => {
        ties.change(
          (one) => one.id === id,
          () => ({ isWriting: false }),
        );
      }),
  },

  written: {
    add: (id, place, messageIds) =>
      Effect.map(now, (writtenAt) => {
        const at = ofPlace(id, place);
        for (const messageId of messageIds.filter((one) => written.get(`${at} ${one}`) === undefined)) {
          written.set(`${at} ${messageId}`, { at, messageId, writtenAt });
        }
      }),
    among: (id, place, messageIds) =>
      Effect.sync(
        () =>
          new Set(messageIds.filter((messageId) => written.get(`${ofPlace(id, place)} ${messageId}`) !== undefined)),
      ),
    unknown: (id, place, messageIds) =>
      Effect.sync(() => {
        const asked = asks.where((one) => one.connectionId === id && one.place === place);
        const posted = new Set(
          replies
            .where((one) => one.place === place && tieOf(one.tieId)?.connectionId === id)
            .flatMap((one) => one.posted),
        );
        return messageIds.filter(
          (messageId) =>
            written.get(`${ofPlace(id, place)} ${messageId}`) === undefined &&
            // One that is being posted may be any of them.
            asked.every((one) => one.messageId !== messageId && (one.messageId !== null || one.isEnded)) &&
            !posted.has(messageId),
        );
      }),
    forgetOld: Effect.map(now, (at) => {
      written.removeWhere(({ writtenAt }) => writtenAt < at - KNOWN_DAYS * DAY);
    }),
  },
});
