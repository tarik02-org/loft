import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import * as JsonText from "@loft/utils/JsonText";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import type { MessageCreated } from "effect/chat/ChatEvent";
import type { ChatMessage } from "effect/chat/ChatMessage";

import type { Known } from "../../ChatRpcs.ts";
import type { ConnectionId } from "../../contract/Chat.ts";
import type { Rule } from "../../rules.ts";
import type { ChatStore } from "../ChatStore.ts";
import type { StoredAsk } from "../store/asks.ts";
import type { Bundle } from "../store/bundles.ts";
import type { LineId, NewLine, ToldAway } from "../store/lines.ts";
import { LineId as LineIdSchema } from "../store/lines.ts";
import { MarkId } from "../store/marks.ts";
import type { Mark } from "../store/marks.ts";
import { againKey } from "../store/messages.ts";
import type { Asker } from "../store/messages.ts";
import type { NewMove } from "../store/moves.ts";
import type { StoredOwner } from "../store/owners.ts";
import type { HeardReaction, NewReaction } from "../store/reactions.ts";
import type { Meant, NewReply, ReplyId } from "../store/replies.ts";
import type { NewPart, Report, ReportId, Reported } from "../store/reports.ts";
import type { Tie, TieId } from "../store/ties.ts";
import type { Begun } from "../telling.ts";

export type Store = ChatStore["Service"];
export type Cursor = Parameters<Store["talks"]["told"]>[1];

export interface TieRow extends Tie {
  readonly lastAt: number;
}

export interface MarkRow extends Mark {
  readonly author: string | null;
  readonly heardId: string | undefined;
  readonly madeAt: number;
  readonly words: string | undefined;
  readonly changedAt: number;
}

export interface ReactionRow extends NewReaction, Pick<HeardReaction, "name" | "words"> {
  readonly madeAt: number;
}

export interface ReplyRow extends Omit<NewReply, "state" | "text" | "reason" | "begins"> {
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

export interface MessageRow {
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

export interface MoveRow extends NewMove {
  readonly id: string;
  readonly key: string;
  readonly isBack: boolean;
}

export interface LineRow extends NewLine {
  readonly id: LineId;
  readonly connectionId: ConnectionId;
  readonly at: number;
  readonly toldTo: ThreadId | undefined;
  readonly isAnswered: boolean;
}

export interface ReportRow extends Report {
  readonly news: number;
  readonly nextAt: number | undefined;
}

export interface ReportedRow extends Reported, Pick<NewPart, "connectionId" | "channel"> {
  readonly reportId: ReportId;
  readonly part: number;
  /** None once it is there. */
  readonly summary: string | null;
}

export interface TalkRow {
  readonly cursor: Cursor | null;
  readonly turn: Begun | null;
  readonly by: string | undefined;
  readonly until: number | undefined;
}

export const DAY = Duration.toMillis("1 day");
export const SECOND = 1000;
export const MOST_KNOWN = 200;
export const now = Clock.currentTimeMillis;

export const saidAt = ({ timestamp }: ChatMessage) => DateTime.toEpochMillis(timestamp);
export const newId = () => crypto.randomUUID();
export const ofPlace = (id: ConnectionId, place: string) => `${id} ${place}`;
export const isUnfinished = ({ state }: ReplyRow) => state === "writing" || state === "waiting" || state === "gone";

/** Somebody of whom no thread knows yet. */
export const isNews =
  (id: ConnectionId) =>
  ({ connectionId, turnedAway, toldTo, isAnswered }: LineRow): boolean =>
    connectionId === id && turnedAway !== undefined && toldTo === undefined && !isAnswered;

export const awayOf = ({ id, connectionId, at, turnedAway }: LineRow): ReadonlyArray<ToldAway> =>
  turnedAway === undefined ? [] : [{ id, connectionId, at, ...turnedAway }];

export const ofReaction = ({ replyId, messageId, userId, emoji }: NewReaction) =>
  [replyId, messageId, userId, emoji].join(" ");

export const about = (id: ConnectionId, what: Rule["about"]) => `${id} ${JsonText.of(what)}`;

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

export const refuse = (isTaken: boolean, what: string) => {
  if (isTaken) {
    throw new Error(`Two have the same ${what}`);
  }
};

export const makeStoreData = () => {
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
    asks,
    bundles,
    codes,
    groups,
    known,
    marks,
    nextMark: () => MarkId.make(String((lastMark += 1))),
    messages,
    moves,
    openings,
    owners,
    reactions,
    replies,
    lines,
    nextLine: () => LineIdSchema.make(`${(lastLine += 1)}`),
    reports,
    reported,
    rules,
    silences,
    talks,
    ties,
    workspaces,
    written,
    lastFirst,
    tieOf,
    isSentTo,
    markOf,
    meantBy,
    messageAt,
    heard,
    isWaitingAs,
    reportOf,
    unsentOf,
    isLastMove,
  };
};

export type StoreData = ReturnType<typeof makeStoreData>;
