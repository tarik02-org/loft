import { storableJson } from "@loft/database/storable";
import * as Request from "@loft/domain/Request";
import type { CallId } from "@loft/domain/CallId";
import type { ThreadId } from "@loft/domain/Thread";
import * as JsonText from "@loft/utils/JsonText";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { RequestStore } from "./RequestStore.ts";
import type { OnCard, RequestPlace, Unwanted } from "./RequestStore.ts";

/** What requests know of the threads that ask them. */
export interface Asking {
  readonly parentId?: ThreadId;
  /** The thread whose agent has started it, as a thread of its own. */
  readonly startedBy?: ThreadId;
  readonly isSettled?: boolean;
}
interface Row {
  readonly place: RequestPlace;
  readonly request: Request.Request;
  /** In which order they were answered, as several may be at the same time. */
  readonly answered?: { readonly time: number; readonly nth: number };
  readonly isTold?: true;
  readonly usedBy?: CallId;
  readonly mark?: string;
  readonly behind?: ReadonlyArray<string>;
  /** Kept also while it waits for as long as it takes, which `request` says nothing of. */
  readonly held?: NonNullable<Request.Request["held"]>;
}

const AskJson = Schema.fromJsonString(Request.Ask);
const EndingJson = Schema.fromJsonString(Request.Ending);
const [encodeAsk, decodeAsk] = [Schema.encodeSync(AskJson), Schema.decodeSync(AskJson)];
const [encodeEnding, decodeEnding] = [Schema.encodeSync(EndingJson), Schema.decodeSync(EndingJson)];
/** As they come back from where they are stored. */
const askOf = (ask: Request.Ask) => decodeAsk(storableJson(encodeAsk(ask)));
const endingOf = (ending: Request.Ending) => decodeEnding(storableJson(encodeEnding(ending)));

const plain = (ask: Request.Ask): Request.Ask => {
  if (ask._tag !== "Approval" || ask.asked === undefined) {
    return ask;
  }
  const { unsure: _unsure, risk: _risk, isAnother: _isAnother, goesBy: _goesBy, chains: _chains, ...asked } = ask.asked;
  return { ...ask, asked };
};
const isSameAsk = (stored: Request.Ask, ask: Request.Ask) => Equal.equals(plain(stored), plain(askOf(ask)));

const withoutTime = ({ goesOnAt: _goesOnAt, held: _held, ...request }: Request.Request) => request;

const isOfFamily = (threads: ReadonlyMap<ThreadId, Asking>, id: ThreadId, of: ThreadId) =>
  id === of || threads.get(id)?.parentId === of;

/**
 * `RequestStore` in memory, for these threads. It does nothing over again and takes nothing back: of a transaction that
 * fails, what it was given stays.
 */
export const requestStoreTest = (threads: ReadonlyMap<ThreadId, Asking>) =>
  Layer.sync(RequestStore, () => {
    let rows: ReadonlyArray<Row> = [];
    let answers = 0;

    const at = (place: RequestPlace) => (row: Row) =>
      row.place.threadId === place.threadId && row.place.callId === place.callId && row.place.key === place.key;
    const isOpen = ({ request }: Row) => request.answer === null;
    const isLeft = ({ request }: Row) => request.leftAt !== undefined;
    /** Changes the one that this is so of, and answers whether there was one. */
    const changeOne = (isIt: (row: Row) => boolean, changed: (row: Row) => Row) => {
      const wasThere = rows.some(isIt);
      change(isIt, changed);
      return wasThere;
    };
    const isUnwanted = (which: Unwanted): ((row: Row) => boolean) => {
      switch (which._tag) {
        case "Place":
          return at(which.place);
        case "Call":
          return ({ place: { threadId, callId }, request: { leftAt } }) =>
            threadId === which.threadId &&
            leftAt === undefined &&
            (callId === which.callId || callId.startsWith(`${which.callId}/`));
        case "Left":
          return ({ request: { leftAt }, place: { threadId } }) =>
            leftAt !== undefined && isOfFamily(threads, threadId, which.threadId);
        case "One":
          return ({ request: { id } }) => id === which.id;
        case "Settled":
          return ({ request: { ask, leftAt }, place }) =>
            (leftAt !== undefined || (ask._tag === "Questions" && !ask.isAwaited)) &&
            threads.get(place.threadId)?.isSettled === true;
      }
    };
    const requests = (isIt: (row: Row) => boolean) =>
      Effect.sync(() => rows.filter(isIt).map(({ request }) => request));
    const change = (isIt: (row: Row) => boolean, changed: (row: Row) => Row) => {
      rows = rows.map((row) => (isIt(row) ? changed(row) : row));
    };
    const now = Effect.map(Clock.currentTimeMillis, (time) => ({ time, nth: (answers += 1) }));
    const answered = (answer: Request.Ending, when?: Row["answered"]) => (row: Row) => ({
      ...row,
      request: { ...row.request, answer: endingOf(answer) },
      ...(when === undefined ? {} : { answered: when }),
    });
    /** The thread that a person began, from which this one comes. */
    const rootOf = (id: ThreadId): ThreadId => {
      const { parentId, startedBy } = threads.get(id) ?? {};
      const from = parentId ?? startedBy;
      return from === undefined ? id : rootOf(from);
    };

    return {
      get: (id) =>
        Effect.map(
          requests(({ request }) => request.id === id),
          ([one]) => one,
        ),
      at: (place) => Effect.map(requests(at(place)), ([one]) => one),
      isSame: (place, ask) => Effect.map(requests(at(place)), (all) => all.some((one) => isSameAsk(one.ask, ask))),
      forgetOther: (place, ask) =>
        Effect.sync(() => {
          rows = rows.filter((row) => !at(place)(row) || isSameAsk(row.request.ask, ask));
        }),
      add: Effect.fnUntraced(function* (place, { ask, programs, answer, mark, behind, goesOnAfter }) {
        if (!threads.has(place.threadId)) {
          return yield* Effect.die(new Error("There is no such thread"));
        }
        const known = { ...(mark === undefined ? {} : { mark }), ...(behind === undefined ? {} : { behind }) };
        if (rows.some(at(place))) {
          change(
            (row) => at(place)(row) && isOpen(row) && row.mark === undefined,
            (row) => ({ ...row, ...known }),
          );
          return false;
        }
        const createdAt = yield* Clock.currentTimeMillis;
        const request: Request.Request = {
          id: Request.RequestId.make(crypto.randomUUID()),
          threadId: place.threadId,
          callId: place.callId,
          ask: askOf(ask),
          answer: answer === null ? null : endingOf(answer),
          createdAt,
          ...(goesOnAfter === undefined ? {} : { goesOnAt: createdAt + goesOnAfter }),
          ...(programs === undefined ? {} : { programs }),
        };
        rows = [
          ...rows,
          {
            place,
            request,
            ...known,
            ...(answer === null ? {} : { answered: yield* now }),
          },
        ];
        return true;
      }),
      move: (place, callId) =>
        Effect.sync(() => {
          const there = rows.filter(isOpen).find(at(place));
          change(
            (row) => row === there,
            ({ request }) => ({ place: { ...place, callId }, request: { ...request, callId } }),
          );
          return there !== undefined;
        }),
      setGoesOnAfter: (place, after) =>
        Effect.sync(() => {
          change(
            (row) => at(place)(row) && isOpen(row) && !isLeft(row),
            (row) => {
              const { createdAt } = row.request;
              const held = row.held;
              return {
                ...row,
                request: {
                  ...withoutTime(row.request),
                  ...(after === undefined
                    ? {}
                    : { goesOnAt: createdAt + after + (held?.lasted ?? 0), ...(held === undefined ? {} : { held }) }),
                },
              };
            },
          );
        }),
      hold: (id, lasts) =>
        Effect.map(Clock.currentTimeMillis, (time) => {
          const until = time + lasts;
          change(
            (row) => row.request.id === id && isOpen(row) && !isLeft(row) && (row.held?.until ?? 0) < until,
            (row) => {
              const { goesOnAt } = row.request;
              if (goesOnAt === undefined) {
                return row;
              }
              const more = until - Math.max(time, row.held?.until ?? time);
              const held = { until, lasted: (row.held?.lasted ?? 0) + more };
              return { ...row, held, request: { ...row.request, goesOnAt: goesOnAt + more, held } };
            },
          );
        }),
      leave: (place) =>
        Effect.map(Clock.currentTimeMillis, (leftAt) =>
          changeOne(
            (row) => at(place)(row) && isOpen(row) && !isLeft(row) && (row.request.goesOnAt ?? 0) <= leftAt + 2,
            (row) => ({ ...row, request: { ...withoutTime(row.request), leftAt } }),
          ),
        ),
      leftIn: (id) =>
        Effect.sync(() =>
          rows
            .filter(
              ({ place, request: { answer, leftAt } }) =>
                place.threadId === id && leftAt !== undefined && (answer === null || answer._tag === "Approved"),
            )
            .map(({ request, answered: when, usedBy = null, mark = null, behind = null }) => ({
              request,
              answeredAt: when?.time ?? null,
              usedBy,
              mark,
              behind,
            })),
        ),
      use: (id, callId) =>
        Effect.sync(() =>
          changeOne(
            (row) =>
              row.request.id === id &&
              isLeft(row) &&
              row.request.answer?._tag === "Approved" &&
              (row.usedBy ?? callId) === callId,
            (row) => ({ ...row, usedBy: callId }),
          ),
        ),
      answerLeft: (id, answer, callId) =>
        Effect.map(now, (when) =>
          changeOne(
            (row) => row.request.id === id && isLeft(row) && isOpen(row),
            (row) => ({ ...answered(answer, when)(row), isTold: true, usedBy: callId }),
          ),
        ),
      untold: Effect.sync(() =>
        rows.flatMap(({ request, answered: when, isTold }) =>
          request.leftAt === undefined || when === undefined || isTold === true
            ? []
            : [{ request, answeredAt: when.time }],
        ),
      ),
      setTold: (id) =>
        Effect.sync(() => {
          const isUsed = rows.some(({ request, usedBy }) => request.id === id && usedBy !== undefined);
          const isMine = changeOne(
            (row) => row.request.id === id && !isOpen(row) && row.isTold !== true,
            (row) => ({ ...row, isTold: true }),
          );
          return isMine && !isUsed;
        }),
      openInWork: (id) =>
        Effect.sync(() =>
          rows.flatMap(({ place: { threadId }, request: { ask, answer, createdAt, leftAt } }) =>
            ask._tag === "Approval" && answer === null && rootOf(threadId) === rootOf(id)
              ? [{ threadId, action: ask.action, about: ask.about ?? null, createdAt, isLeft: leftAt !== undefined }]
              : [],
          ),
        ),
      answer: (id, answer) =>
        Effect.map(now, (when) => {
          const before = rows.find(({ request }) => request.id === id)?.request.answer;
          if (before === null) {
            change(({ request }) => request.id === id, answered(answer, when));
            return "first";
          }
          return Equal.equals(before, endingOf(answer)) ? "same" : "late";
        }),
      amend: (id, answer) =>
        Effect.sync(() => {
          change((row) => row.request.id === id && !isOpen(row), answered(answer));
        }),
      withdraw: (which, by) =>
        Effect.sync(() => {
          const unwanted = new Set(rows.filter(isOpen).filter(isUnwanted(which)));
          change(
            (row) => isLeft(row) && !isOpen(row) && isUnwanted(which)(row),
            (row) => ({ ...row, isTold: true, usedBy: row.usedBy ?? row.place.callId }),
          );
          rows = rows.flatMap((row) =>
            !unwanted.has(row)
              ? [row]
              : row.request.ask._tag === "Questions"
                ? [answered({ _tag: "Withdrawn", by })(row)]
                : [],
          );
        }),
      credentialsAsked: Effect.map(
        requests((row) => !isOpen(row) && row.request.ask._tag === "Credential"),
        (all) => all.toReversed(),
      ),
      open: requests(isOpen),
      ofThread: (id) => requests(({ place: { threadId } }) => isOfFamily(threads, threadId, id)),
      declined: (id) =>
        Effect.sync(() => {
          const last = new Map<string, OnCard & { readonly nth: number }>();
          const inOrder = rows.toSorted((one, other) => (one.answered?.nth ?? 0) - (other.answered?.nth ?? 0));
          for (const { place, request, answered: when } of inOrder) {
            const { ask, answer } = request;
            const isWord = answer !== null && answer._tag !== "Withdrawn" && answer.access === undefined;
            if (when !== undefined && isWord && ask._tag === "Approval" && rootOf(place.threadId) === rootOf(id)) {
              const { action, about = null } = ask;
              // The last word stands at its own time, and not at that of the first.
              const key = JsonText.of([action.kind, action.target, action.detail]);
              last.set(key, { action, about, answer, answeredAt: when.time, nth: when.nth });
            }
          }
          return [...last.values()]
            .filter(({ answer }) => answer._tag === "Declined")
            .toSorted((one, other) => one.nth - other.nth)
            .map(({ nth: _nth, ...declined }) => declined);
        }),
      allowedOnce: (ids, since, most) =>
        Effect.sync(() =>
          rows
            .toSorted((one, other) => (one.answered?.nth ?? 0) - (other.answered?.nth ?? 0))
            .flatMap(({ place, request: { ask, answer }, answered: when }): ReadonlyArray<OnCard> => {
              const isAllowed =
                answer?._tag === "Approved" && ["access", "approver", "longer"].every((name) => !(name in answer));
              return ids.includes(place.threadId) && ask._tag === "Approval" && isAllowed && when !== undefined
                ? [{ action: ask.action, about: ask.about ?? null, answer, answeredAt: when.time }]
                : [];
            })
            .filter(({ answeredAt }) => answeredAt >= since)
            .slice(-most),
        ),
    };
  });
