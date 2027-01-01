import type { ThreadId } from "@loft/domain/Thread";
import type { ProjectId } from "@loft/domain/Project";
import * as JsonText from "@loft/utils/JsonText";
import type { MessageCreated } from "effect/chat/ChatEvent";
import type { ChatMessage } from "effect/chat/ChatMessage";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";

import type { Known } from "../ChatRpcs.ts";
import type { ConnectionId } from "../contract/Chat.ts";
import type { Rule } from "../rules.ts";
import { ChatStore } from "./ChatStore.ts";
import type { StoredAsk } from "./store/asks.ts";
import { AFTER, afterOf } from "./store/bundles.ts";
import type { Bundle } from "./store/bundles.ts";
import { inRows } from "./store/channels.ts";
import { LineId } from "./store/lines.ts";
import type { NewLine, ToldAway } from "./store/lines.ts";
import { MarkId } from "./store/marks.ts";
import type { Mark, NewMark } from "./store/marks.ts";
import { againKey, KNOWN_DAYS } from "./store/messages.ts";
import type { Asker, HeardMessage } from "./store/messages.ts";
import type { NewMove } from "./store/moves.ts";
import type { StoredOwner } from "./store/owners.ts";
import { ReportId } from "./store/reports.ts";
import type { NewPart, Report, Reported } from "./store/reports.ts";
import type { HeardReaction, NewReaction } from "./store/reactions.ts";
import { ReplyId, TOLD_DAYS } from "./store/replies.ts";
import type { Meant, NewReply, PendingReply } from "./store/replies.ts";
import { TieId } from "./store/ties.ts";
import type { Tie } from "./store/ties.ts";
import type { Begun } from "./telling.ts";

type Store = ChatStore["Service"];
type Cursor = Parameters<Store["talks"]["told"]>[1];

interface TieRow extends Tie {
  readonly lastAt: number;
}
interface MarkRow extends Mark {
  readonly author: string | null;
  readonly heardId: string | undefined;
  readonly madeAt: number;
  readonly words: string | undefined;
  readonly changedAt: number;
}
interface ReactionRow extends NewReaction, Pick<HeardReaction, "name" | "words"> {
  readonly madeAt: number;
}
interface ReplyRow extends Omit<NewReply, "state" | "text" | "reason" | "begins"> {
  readonly id: ReplyId;
  readonly state: NewReply["state"] | "gone";
  readonly text: string | undefined;
  readonly reason: string | undefined;
  readonly posted: ReadonlyArray<string>;
  readonly isAnswer: boolean;
  readonly madeAt: number;
  readonly begins: string;
  readonly isTold: boolean;
}
interface MessageRow {
  readonly id: string;
  readonly connectionId: ConnectionId;
  readonly key: string;
  readonly event: MessageCreated | undefined;
  readonly saidAt: number;
  readonly tries: number;
  readonly nextAt: number | undefined;
  readonly asker: Asker | undefined;
  readonly version: number;
  readonly again: TieId | null;
}
interface MoveRow extends NewMove {
  readonly id: string;
  readonly key: string;
  readonly isBack: boolean;
}
interface LineRow extends NewLine {
  readonly id: LineId;
  readonly connectionId: ConnectionId;
  readonly at: number;
  readonly toldTo: ThreadId | undefined;
  readonly isAnswered: boolean;
}
/** Somebody of whom no thread knows yet. */
const isNews =
  (id: ConnectionId) =>
  ({ connectionId, turnedAway, toldTo, isAnswered }: LineRow): boolean =>
    connectionId === id && turnedAway !== undefined && toldTo === undefined && !isAnswered;
interface ReportRow extends Report {
  readonly news: number;
  readonly nextAt: number | undefined;
}
interface ReportedRow extends Reported, Pick<NewPart, "connectionId" | "channel"> {
  readonly reportId: ReportId;
  readonly part: number;
  /** None once it is there. */
  readonly summary: string | null;
}
interface TalkRow {
  readonly cursor: Cursor | null;
  readonly turn: Begun | null;
  readonly by: string | undefined;
  readonly until: number | undefined;
}

const DAY = Duration.toMillis("1 day");
const SECOND = 1000;
const MOST_KNOWN = 200;
const now = Clock.currentTimeMillis;
const saidAt = ({ timestamp }: ChatMessage) => DateTime.toEpochMillis(timestamp);
const newId = () => crypto.randomUUID();
const ofPlace = (id: ConnectionId, place: string) => `${id} ${place}`;
const isUnfinished = ({ state }: ReplyRow) => state === "writing" || state === "waiting" || state === "gone";

/** What PostgreSQL keeps: no text with a zero in it. */
const kept = <Row>(row: Row): Row => {
  if (JsonText.of(row).includes(String.raw`\u0000`)) {
    throw new Error("PostgreSQL has no text with a zero in it");
  }
  return row;
};
/** Rows by their key, in the order in which they came. */
const makeTable = <Key, Row extends object>() => {
  const rows = new Map<Key, Row>();
  return {
    get: (key: Key) => rows.get(key),
    set: (key: Key, row: Row) => void rows.set(key, kept(row)),
    remove: (key: Key) => rows.delete(key),
    where: (isIt: (row: Row) => boolean = () => true) => [...rows.values()].filter(isIt),
    /** Of those that are there, and answers how many these were. */
    change: (isIt: (row: Row) => boolean, changed: (row: Row) => Partial<Row>): number => {
      const found = [...rows].filter(([, row]) => isIt(row));
      for (const [key, row] of found) {
        rows.set(key, kept({ ...row, ...changed(row) }));
      }
      return found.length;
    },
    removeWhere: (isIt: (row: Row) => boolean): number => {
      const found = [...rows].filter(([, row]) => isIt(row));
      for (const [key] of found) {
        rows.delete(key);
      }
      return found.length;
    },
  };
};
const refuse = (isTaken: boolean, what: string) => {
  if (isTaken) {
    throw new Error(`Two have the same ${what}`);
  }
};

const ofReaction = ({ replyId, messageId, userId, emoji }: NewReaction) =>
  [replyId, messageId, userId, emoji].join(" ");
const about = (id: ConnectionId, what: Rule["about"]) => `${id} ${JsonText.of(what)}`;

const makeChatStoreTest = Effect.sync((): Store => {
  const asks = makeTable<string, StoredAsk & { readonly askedAt: number; readonly isEnded: boolean }>();
  const bundles = makeTable<string, Bundle & { readonly dueAt: number }>();
  const codes = makeTable<ConnectionId, { readonly code: string; readonly wrong: number; readonly until: number }>();
  const groups = makeTable<
    string,
    {
      readonly id: ConnectionId;
      readonly place: string;
      readonly name: string;
      readonly messageId: string | null;
      readonly askedAt: number | undefined;
    }
  >();
  const known = makeTable<string, Known & { readonly id: ConnectionId; readonly seenAt: number }>();
  const marks = makeTable<MarkId, MarkRow>();
  /** None is given again, also where those before it are gone. */
  let lastMark = 0;
  const messages = makeTable<string, MessageRow>();
  const moves = makeTable<string, MoveRow>();
  const openings = makeTable<string, { readonly threadId: ThreadId }>();
  const owners = makeTable<ConnectionId, StoredOwner>();
  const reactions = makeTable<string, ReactionRow>();
  const replies = makeTable<ReplyId, ReplyRow>();
  const lines = makeTable<LineId, LineRow>();
  let lastLine = 0;
  const awayOf = ({ id, connectionId, at, turnedAway }: LineRow): ReadonlyArray<ToldAway> =>
    turnedAway === undefined ? [] : [{ id, connectionId, at, ...turnedAway }];
  const reports = makeTable<ReportId, ReportRow>();
  const reported = makeTable<string, ReportedRow>();
  const rules = makeTable<string, Rule & { readonly id: ConnectionId }>();
  const silences = makeTable<string, { readonly threadId: ThreadId; readonly sentAs: string }>();
  const talks = makeTable<ThreadId, TalkRow>();
  const ties = makeTable<TieId, TieRow>();
  const workspaces = makeTable<
    ConnectionId,
    { readonly projectId: ProjectId | null; readonly inboxId: ThreadId | null }
  >();
  const written = makeTable<string, { readonly at: string; readonly messageId: string; readonly writtenAt: number }>();

  const lastFirst = (all: ReadonlyArray<TieRow>): Array<Tie> =>
    all
      .toSorted((one, other) => other.lastAt - one.lastAt || one.id.localeCompare(other.id))
      .map(({ lastAt: _lastAt, ...tie }) => tie);
  const tieOf = (id: TieId | null) => (id === null ? undefined : ties.get(id));
  const isSentTo =
    (id: ConnectionId, channel: string) =>
    ({ tieId, state, reaction, posted }: ReplyRow): boolean => {
      const tie = tieOf(tieId);
      const isThere = state === "sent" || (state === "writing" && posted.length > 0);
      return tie?.connectionId === id && tie.channel === channel && isThere && reaction === undefined;
    };
  const markOf = ({ id, tieId, messageId, authorId }: MarkRow): Mark => ({ id, tieId, messageId, authorId });
  /** By what the service calls it; nothing once its place is gone. */
  const meantBy = (id: MarkId | undefined): ReadonlyArray<Meant> => {
    const mark = id === undefined ? undefined : marks.get(id);
    const tie = mark === undefined ? undefined : ties.get(mark.tieId);
    return mark === undefined || tie === undefined
      ? []
      : [{ by: mark.author, connectionId: tie.connectionId, place: tie.place, messageId: mark.messageId }];
  };
  const messageAt = (id: ConnectionId, key: string) =>
    messages.where((one) => one.connectionId === id && one.key === key)[0];
  const heard = (
    connectionId: ConnectionId,
    key: string,
    message: ChatMessage,
    more: Pick<MessageRow, "event" | "nextAt"> & Partial<Pick<MessageRow, "again">>,
  ) => {
    const id = newId();
    const fresh = { tries: 0, asker: undefined, version: 0, again: null };
    messages.set(id, { id, connectionId, key, saidAt: saidAt(message), ...fresh, ...more });
    return id;
  };
  /** Not given to a thread yet, also where it is there again. */
  const isWaitingAs =
    (connectionId: ConnectionId, key: string) =>
    (one: MessageRow): boolean =>
      one.connectionId === connectionId &&
      one.nextAt !== undefined &&
      (one.key === key || one.key.startsWith(againKey(key, "")));
  const reportOf = (row: ReportRow | undefined): Report | undefined => {
    if (row === undefined) {
      return undefined;
    }
    const { news: _news, nextAt: _nextAt, ...report } = row;
    return report;
  };
  /** Those whose part is not there yet, the first one first. */
  const unsentOf = (id: ReportId) =>
    reported
      .where(({ reportId, summary }) => reportId === id && summary !== null)
      .toSorted((one, other) => one.part - other.part);
  const isLastMove = ({ id, tieId, toId, isBack }: MoveRow) =>
    !isBack && tieOf(tieId)?.threadId === toId && moves.where((one) => one.tieId === tieId).at(-1)?.id === id;

  return {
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

    marks: {
      add: (tieId, all: ReadonlyArray<NewMark>) =>
        Effect.map(now, (madeAt) => {
          const found = new Map<string, MarkId>();
          for (const { messageId, authorId, author, heardId } of all) {
            const [before] = marks.where((one) => one.tieId === tieId && one.messageId === messageId);
            const id = before?.id ?? MarkId.make(String((lastMark += 1)));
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
        Effect.sync(
          () => messages.change(isWaitingAs(id, key), ({ version }) => ({ event, version: version + 1 })) > 0,
        ),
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
          if (
            lines.where((one) => one.connectionId === connectionId && one.messageId === line.messageId).length === 0
          ) {
            const id = LineId.make(`${(lastLine += 1)}`);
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
              (one) =>
                one.connectionId === id && one.turnedAway?.who.id === userId && one.at > since && !one.isAnswered,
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
        Effect.sync(() => {
          return replies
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
            });
        }),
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
      silences: (id) =>
        Effect.sync(() => silences.where(({ threadId }) => threadId === id).map(({ sentAs }) => sentAs)),
      addSilence: (threadId, sentAs) => Effect.sync(() => silences.set(`${threadId} ${sentAs}`, { threadId, sentAs })),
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
      known: (id) =>
        Effect.sync(() =>
          known
            .where((one) => one.id === id)
            .toReversed()
            .toSorted((one, other) => other.seenAt - one.seenAt)
            .slice(0, MOST_KNOWN)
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
              ({ connectionId, place, isFirst }) =>
                !isFirst && connectionId === one.connectionId && place === one.place,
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
          refuse(
            ties.where((one) => one.id !== id && one.threadId === threadId && one.name === name).length > 0,
            "name",
          );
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
  };
});

/**
 * `ChatStore` in memory. All rows are of this version, and nobody else writes them. Nothing goes with a thread that is
 * deleted: what the database makes of that, and of two at the same moment, is only in `chatStoreLive.test.ts`.
 */
export const ChatStoreTest = Layer.effect(ChatStore, makeChatStoreTest);
