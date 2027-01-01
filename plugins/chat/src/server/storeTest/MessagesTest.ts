import * as Effect from "effect/Effect";

import type { MarkId, NewMark } from "../store/marks.ts";
import { KNOWN_DAYS } from "../store/messages.ts";
import type { HeardMessage } from "../store/messages.ts";
import { ReportId } from "../store/reports.ts";
import type { TieId } from "../store/ties.ts";
import { DAY, SECOND, awayOf, isNews, newId, now, ofPlace, refuse } from "./TablesTest.ts";
import type { Store, StoreData } from "./TablesTest.ts";

export const makeMessagesStores = ({
  lines,
  marks,
  messages,
  moves,
  replies,
  reported,
  reports,
  ties,
  nextLine,
  nextMark,
  tieOf,
  markOf,
  messageAt,
  heard,
  isWaitingAs,
  reportOf,
  unsentOf,
  isLastMove,
}: StoreData): Pick<Store, "marks" | "messages" | "moves" | "lines" | "reports"> => ({
  marks: {
    add: (tieId, all: ReadonlyArray<NewMark>) =>
      Effect.map(now, (madeAt) => {
        const found = new Map<string, MarkId>();
        for (const { messageId, authorId, author, heardId } of all) {
          const [before] = marks.where((one) => one.tieId === tieId && one.messageId === messageId);
          const id = before?.id ?? nextMark();
          const row = before ?? { id, tieId, messageId, authorId, author, madeAt, words: undefined, changedAt: 0 };
          const words = heardId === undefined ? row.words : undefined;
          marks.set(id, { ...row, words, heardId: heardId ?? before?.heardId });
          found.set(messageId, id);
        }
        return found;
      }),
    named: (name) =>
      Effect.sync(() => {
        const [found] = marks.where(({ id }) => id === name);
        return found === undefined ? undefined : markOf(found);
      }),
    heardAs: (tie, heardId) =>
      Effect.sync(() => {
        const [found] = marks.where((one) => one.tieId === tie && one.heardId === heardId);
        return found === undefined ? undefined : markOf(found);
      }),
    saidIn: (id, place, messageId) =>
      Effect.sync(() =>
        marks
          .where((one) => one.messageId === messageId)
          .flatMap(({ tieId, heardId }) => {
            const tie = ties.get(tieId);
            const isThere = tie?.connectionId === id && [tie.place, tie.channel].includes(place);
            return isThere && heardId !== undefined ? [{ tieId, heardId }] : [];
          })
          .at(-1),
      ),
    hasWritten: (id, places, userId) =>
      Effect.sync(() =>
        marks
          .where((one) => one.authorId === userId)
          .some(({ tieId }) => {
            const tie = ties.get(tieId);
            return tie?.connectionId === id && places.includes(tie.place);
          }),
      ),
    areOfBots: (id, channel, most, since) =>
      Effect.sync(() => {
        const last = marks
          .where(({ tieId, heardId, madeAt }) => {
            const tie = ties.get(tieId);
            return heardId !== undefined && madeAt > since && tie?.connectionId === id && tie.channel === channel;
          })
          .slice(-most);
        const isOfBot = ({ heardId = "" }: (typeof last)[number]) => messages.get(heardId)?.asker?.who.isBot === true;
        return last.length === most && last.every(isOfBot);
      }),
    toldIn: ({ connectionId, channel, threadId }, ids) =>
      Effect.sync(() => {
        const there = new Set(
          ties
            .where((one) => one.connectionId === connectionId && one.channel === channel && one.threadId === threadId)
            .map(({ id }) => id),
        );
        const found = marks.where(({ tieId, messageId }) => there.has(tieId) && ids.includes(messageId));
        return new Set(found.map(({ messageId }) => messageId));
      }),
    changed: (tie, heardId, words) =>
      Effect.map(now, (changedAt) => {
        marks.change(
          (one) => one.tieId === tie && one.heardId === heardId,
          () => ({ words, changedAt }),
        );
      }),
    changedIn: (id) =>
      Effect.sync(() =>
        marks
          .where((one) => tieOf(one.tieId)?.threadId === id)
          .toSorted((one, other) => other.changedAt - one.changedAt || Number(one.id) - Number(other.id))
          .flatMap(({ id: mark, tieId, heardId, words }) =>
            words === undefined || heardId === undefined
              ? []
              : [{ id: mark, called: tieOf(tieId)?.called ?? "", tieId, heardId, words }],
          ),
      ),
    forgetOld: Effect.map(now, (at) => {
      const named = new Set<MarkId>();
      for (const { answers, forwards } of replies.where()) {
        if (answers !== undefined) {
          named.add(answers.mark.id);
        }
        for (const mark of forwards ?? []) {
          named.add(mark.id);
        }
      }
      marks.removeWhere(({ id, madeAt }) => madeAt < at - KNOWN_DAYS * DAY && !named.has(id));
    }),
  },

  messages: {
    keep: (id, key, event, again = null) =>
      Effect.map(now, (nextAt) => {
        if (messageAt(id, key) === undefined) {
          heard(id, key, event.message, { event, nextAt, again });
        }
      }),
    reword: (id, key, event) =>
      Effect.sync(() => messages.change(isWaitingAs(id, key), ({ version }) => ({ event, version: version + 1 })) > 0),
    drop: (id, key) =>
      Effect.sync(() => messages.change(isWaitingAs(id, key), () => ({ event: undefined, nextAt: undefined })) > 0),
    passOver: (id, key, { message }) =>
      Effect.sync(() => {
        const isNew = messageAt(id, key) === undefined;
        if (isNew) {
          heard(id, key, message, { event: undefined, nextAt: undefined });
        }
        return isNew;
      }),
    waiting: Effect.map(now, (at) =>
      messages
        .where(({ nextAt }) => nextAt !== undefined && nextAt <= at)
        .toSorted((one, other) => one.saidAt - other.saidAt)
        .flatMap(({ id, connectionId, event, tries, version, again }): ReadonlyArray<HeardMessage> =>
          event === undefined ? [] : [{ id, connectionId, event, tries, version, again }],
        ),
    ),
    lock: ({ id, version }) =>
      Effect.sync(() => {
        const found = messages.get(id);
        return found?.nextAt !== undefined && found.version === version;
      }),
    done: (id) =>
      Effect.sync(() => {
        messages.change(
          (one) => one.id === id,
          () => ({ nextAt: undefined, event: undefined }),
        );
      }),
    setAsker: (id, asker) =>
      Effect.sync(() => {
        messages.change(
          (one) => one.id === id,
          () => ({ asker }),
        );
      }),
    askerOf: (id) =>
      Effect.sync(() => {
        const found = messages.get(id);
        return found?.asker === undefined ? undefined : { ...found.asker, connectionId: found.connectionId };
      }),
    rowOf: (id, key, message) =>
      Effect.sync(() => messageAt(id, key)?.id ?? heard(id, key, message, { event: undefined, nextAt: undefined })),
    forgetOld: Effect.map(now, (at) => {
      messages.removeWhere((one) => one.nextAt === undefined && one.saidAt < at - KNOWN_DAYS * DAY);
    }),
    later: (id, seconds) =>
      Effect.map(now, (at) => {
        messages.change(
          (one) => one.id === id && one.nextAt !== undefined,
          ({ tries }) => ({ tries: tries + 1, nextAt: at + seconds * SECOND }),
        );
      }),
    nextAt: Effect.map(now, (at) => {
      const all = messages.where().flatMap(({ nextAt }) => (nextAt !== undefined && nextAt > at ? [nextAt] : []));
      return all.length === 0 ? undefined : Math.min(...all);
    }),
  },

  moves: {
    add: (key, move) =>
      Effect.sync(() => {
        refuse(moves.where((one) => one.key === key).length > 0, "call");
        const id = newId();
        moves.set(id, { ...move, id, key, isBack: false });
        return id;
      }),
    hasMoved: (message) => Effect.sync(() => moves.where((one) => one.message === message).length > 0),
    namesFrom: (id) =>
      Effect.sync(() => {
        const named = new Map<string, { readonly tieId: TieId; readonly called: string }>();
        for (const { name, tieId } of moves.where((one) => one.fromId === id && one.isWhole)) {
          const tie = ties.get(tieId);
          if (tie !== undefined) {
            named.set(name, { tieId, called: tie.called });
          }
        }
        return [...named]
          .toSorted(([one], [other]) => one.localeCompare(other))
          .map(([name, { tieId, called }]) => ({ name, tieId, called }));
      }),
    hasHandedOn: (id, name) =>
      Effect.sync(
        () => moves.where((one) => one.fromId === id && one.name === name && one.isWhole && !one.isBack).length > 0,
      ),
    get: (id) => Effect.sync(() => moves.get(id)),
    by: (key) => Effect.sync(() => moves.where((one) => one.key === key)[0]),
    isLast: (id) => Effect.sync(() => moves.where((one) => one.id === id && isLastMove(one)).length > 0),
    setBack: (id) =>
      Effect.sync(() => {
        moves.change(
          (one) => one.id === id,
          () => ({ isBack: true }),
        );
      }),
  },

  lines: {
    add: (connectionId, line) =>
      Effect.map(now, (at) => {
        if (lines.where((one) => one.connectionId === connectionId && one.messageId === line.messageId).length === 0) {
          const id = nextLine();
          lines.set(id, { ...line, id, connectionId, at, toldTo: undefined, isAnswered: false });
        }
      }),
    among: (id, messageIds) =>
      Effect.sync(() => {
        const [found] = messageIds.flatMap((messageId) =>
          lines.where((one) => one.connectionId === id && one.messageId === messageId),
        );
        return found === undefined ? undefined : { messageId: found.messageId, words: found.words };
      }),
    isTold: (id, userId, since) =>
      Effect.sync(
        () =>
          lines.where(
            (one) => one.connectionId === id && one.turnedAway?.who.id === userId && one.at > since && !one.isAnswered,
          ).length > 0,
      ),
    tellAway: (id, threadId) =>
      Effect.sync(() => {
        const found = lines.where(isNews(id)).flatMap(awayOf);
        lines.change(isNews(id), () => ({ toldTo: threadId }));
        return found;
      }),
    away: (threadId, name) =>
      Effect.sync(() => lines.where((one) => one.id === name && one.toldTo === threadId).flatMap(awayOf)[0]),
    takeAnswer: (id) =>
      Effect.sync(
        () =>
          lines.change(
            (one) => one.id === id && !one.isAnswered,
            () => ({ isAnswered: true }),
          ) > 0,
      ),
    giveBack: (id) =>
      Effect.sync(() => {
        lines.change(
          (one) => one.id === id,
          () => ({ isAnswered: false }),
        );
      }),
    forgetOld: Effect.map(now, (at) => {
      lines.removeWhere((one) => one.at < at - KNOWN_DAYS * DAY);
    }),
  },

  reports: {
    add: ({ tieId, projectId, title }) =>
      Effect.sync(() => {
        const id = ReportId.make(newId());
        reports.set(id, {
          id,
          tieId,
          projectId,
          title,
          threadId: null,
          state: "working",
          tries: 0,
          news: 0,
          nextAt: undefined,
        });
        return id;
      }),
    lock: (id) => Effect.sync(() => reportOf(reports.get(id))),
    ofTie: (id) => Effect.sync(() => reportOf(reports.where((one) => one.tieId === id).at(-1))),
    ofThread: (id) => Effect.sync(() => reportOf(reports.where((one) => one.threadId === id)[0])),
    handed: (id, channel, ids) =>
      Effect.sync(
        () =>
          new Set(
            reported
              .where((one) => one.connectionId === id && one.channel === channel && ids.includes(one.messageId))
              .map(({ messageId }) => messageId),
          ),
      ),
    addPart: (reportId, { connectionId, channel, summary, messages: all }) =>
      Effect.map(now, (nextAt) => {
        const part = Math.max(0, ...reported.where((one) => one.reportId === reportId).map((one) => one.part)) + 1;
        for (const { place, messageId } of all) {
          const key = `${ofPlace(connectionId, channel)} ${messageId}`;
          refuse(reported.get(key) !== undefined, "message");
          reported.set(key, { connectionId, channel, reportId, place, messageId, part, summary });
        }
        reports.change(
          ({ id }) => id === reportId,
          () => ({ nextAt, tries: 0, state: "working" }),
        );
      }),
    unsent: (id) =>
      Effect.sync(() => {
        const all = unsentOf(id);
        const [first] = all;
        const [one, ...others] = all
          .filter(({ part }) => part === first?.part)
          .toSorted((left, right) => left.messageId.localeCompare(right.messageId))
          .map(({ place, messageId }) => ({ place, messageId }));
        return first === undefined || one === undefined
          ? undefined
          : { part: first.part, summary: first.summary ?? "", messages: [one, ...others] };
      }),
    sent: (reportId, part, threadId) =>
      Effect.sync(() => {
        reported.change(
          (one) => one.reportId === reportId && one.part === part,
          () => ({ summary: null }),
        );
        const isLeft = unsentOf(reportId).length > 0;
        reports.change(
          ({ id }) => id === reportId,
          ({ nextAt }) => ({ threadId, tries: 0, nextAt: isLeft ? nextAt : undefined }),
        );
      }),
    later: (reportId) =>
      Effect.map(now, (at) => {
        reports.change(
          ({ id }) => id === reportId,
          ({ tries }) => ({ tries: tries + 1, nextAt: at + 60 * SECOND }),
        );
      }),
    drop: (reportId, part) =>
      Effect.sync(() => {
        reported.removeWhere((one) => one.reportId === reportId && one.part === part);
        if (unsentOf(reportId).length === 0) {
          reports.change(
            ({ id }) => id === reportId,
            () => ({ nextAt: undefined }),
          );
          reports.removeWhere((one) => one.id === reportId && one.threadId === null);
        }
      }),
    due: Effect.map(now, (at) =>
      reports
        .where(({ nextAt }) => nextAt !== undefined && nextAt <= at)
        .toSorted((one, other) => (one.nextAt ?? 0) - (other.nextAt ?? 0))
        .flatMap((one) => reportOf(one) ?? []),
    ),
    nextAt: Effect.map(now, (at) => {
      const all = reports.where().flatMap(({ nextAt }) => (nextAt !== undefined && nextAt > at ? [nextAt] : []));
      return all.length === 0 ? undefined : Math.min(...all);
    }),
    open: Effect.sync(() =>
      reports
        .where(({ state, threadId }) => state !== "over" && threadId !== null)
        .flatMap((one) => reportOf(one) ?? []),
    ),
    tells: (reportId, state) =>
      Effect.sync(() => {
        const isNew = reports.change(
          (one) => one.id === reportId && one.state !== state,
          ({ news }) => ({ state, news: news + 1 }),
        );
        return isNew === 0 ? undefined : reports.get(reportId)?.news;
      }),
  },
});
