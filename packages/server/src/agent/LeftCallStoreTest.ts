import { storableJson } from "@loft/database/storable";
import type { CallId } from "@loft/domain/CallId";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { LeftOutcome } from "../threads/outcomes.ts";
import { LeftCallStore, StoredLeftCall } from "./LeftCallStore.ts";
import { tellingOf } from "./silenceTold.ts";
import type { Told } from "./silenceTold.ts";

type Row = StoredLeftCall & { readonly needsPerson: boolean; readonly isMuted: boolean };

const [encodeInput, decodeInput] = [
  Schema.encodeSync(StoredLeftCall.fields.input),
  Schema.decodeSync(StoredLeftCall.fields.input),
];
const [encodeOutcome, decodeOutcome] = [Schema.encodeSync(LeftOutcome), Schema.decodeSync(LeftOutcome)];

/** `LeftCallStore` in memory, for these threads. Of a transaction that fails, what it was given stays. */
export const leftCallStoreTest = (threads: ReadonlySet<ThreadId>) =>
  Layer.sync(LeftCallStore, () => {
    let rows: ReadonlyArray<Row> = [];
    /** By the thread and the call that is silent. */
    const silent = new Map<string, Told>();

    const isIt =
      ({ threadId, callId }: { readonly threadId: ThreadId; readonly callId: CallId }) =>
      (row: Row) =>
        row.threadId === threadId && row.callId === callId;
    const ofThread = (id: ThreadId) => rows.filter(({ threadId }) => threadId === id);

    return LeftCallStore.of({
      all: Effect.sync(() => rows.map(({ needsPerson: _needsPerson, isMuted: _isMuted, ...row }) => row)),
      ofThread: (id) =>
        Effect.sync(() =>
          ofThread(id).map(({ callId, n, tool, input, outcome, needsPerson, isMuted }) => ({
            callId,
            n,
            tool,
            input,
            isOver: outcome !== null,
            needsPerson,
            isMuted,
          })),
        ),
      running: Effect.sync(() =>
        rows.flatMap(({ threadId, callId, outcome }) => (outcome === null ? [{ threadId, callId }] : [])),
      ),
      add: Effect.fnUntraced(function* (call) {
        const { threadId, callId, tool, input } = call;
        if (!threads.has(threadId)) {
          return yield* Effect.die(new Error("There is no such thread"));
        }
        const known = rows.find(isIt(call));
        if (known !== undefined) {
          rows = rows.map((row) => (row === known ? { ...row, tool } : row));
          return known.n;
        }
        const n = ofThread(threadId).length + 1;
        const stored = decodeInput(storableJson(encodeInput(input)));
        rows = [
          ...rows,
          {
            threadId,
            callId,
            n,
            tool,
            input: stored,
            outcome: null,
            endedBy: null,
            needsPerson: false,
            isMuted: false,
          },
        ];
        return n;
      }),
      tellSilent: ({ silent: callId, since, now, ...call }) =>
        Effect.sync(() => {
          if (rows.find(isIt(call))?.outcome !== null) {
            return { nth: undefined, next: undefined };
          }
          const key = `${call.threadId} ${callId}`;
          const told = silent.get(key);
          const telling = tellingOf(told, since, now);
          if (telling.nth !== undefined) {
            silent.set(key, { at: told?.at ?? now, times: telling.nth });
          }
          return telling;
        }),
      setNeedsPerson: ({ needsPerson, ...call }) =>
        Effect.sync(() => {
          rows = rows.map((row) => (isIt(call)(row) ? { ...row, needsPerson } : row));
        }),
      mute: (call) =>
        Effect.sync(() => {
          rows = rows.map((row) => (isIt(call)(row) ? { ...row, isMuted: true } : row));
        }),
      end: ({ outcome, endedBy, ...call }) =>
        Effect.sync(() => {
          const one = rows.find(isIt(call));
          if (one?.outcome !== null) {
            return false;
          }
          const stored = decodeOutcome(storableJson(encodeOutcome(outcome)));
          rows = rows.map((row) => (row === one ? Object.assign({}, row, { outcome: stored, endedBy }) : row));
          return true;
        }),
    });
  });
