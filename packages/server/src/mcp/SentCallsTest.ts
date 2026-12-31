import type { CallId } from "@loft/domain/CallId";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { SentCalls } from "./SentCalls.ts";
import type { SentCallId, SentCallState } from "./SentCalls.ts";

interface Row {
  readonly call: SentCallId;
  readonly state: SentCallState;
  readonly output?: string;
}

const FRESH: SentCallState = { isLost: false, round: 0, waiting: null };

/** `SentCalls` in memory. It does not ask whether there are such threads. */
export const SentCallsTest = Layer.sync(SentCalls, () => {
  let rows: ReadonlyArray<Row> = [];

  const is =
    ({ threadId, callId }: SentCallId) =>
    ({ call }: Row) =>
      call.threadId === threadId && call.callId === callId;
  const isOfScript =
    ({ threadId, callId }: SentCallId) =>
    ({ call }: Row) =>
      call.threadId === threadId && call.callId.startsWith(`${callId}/`);
  /** A call that was never sent is not there to change. */
  const change = (isIt: (row: Row) => boolean, changed: (row: Row) => Row) =>
    Effect.sync(() => {
      rows = rows.map((row) => (isIt(row) ? changed(row) : row));
    });

  return SentCalls.of({
    state: (call) => Effect.sync(() => rows.find(is(call))?.state ?? FRESH),
    sent: (call) =>
      Effect.suspend(() => {
        if (!rows.some(is(call))) {
          rows = [...rows, { call, state: FRESH }];
        }
        return change(is(call), (row) => ({ ...row, state: { ...row.state, isLost: true } }));
      }),
    refused: (call) => change(is(call), (row) => ({ ...row, state: { ...row.state, isLost: false } })),
    asked: (call, waiting) =>
      change(is(call), (row) => ({ ...row, state: { isLost: false, round: row.state.round + 1, waiting } })),
    answered: (call, output) => change(is(call), (row) => ({ ...row, output })),
    hide: (script, hidden) =>
      change(isOfScript(script), (row) => (row.output === undefined ? row : { ...row, output: hidden(row.output) })),
    outputs: (script) =>
      Effect.sync(
        () =>
          new Map(
            rows
              .filter(isOfScript(script))
              .flatMap(({ call, output }): ReadonlyArray<readonly [CallId, string]> =>
                output === undefined ? [] : [[call.callId, output]],
              ),
          ),
      ),
    ended: (call) =>
      Effect.sync(() => {
        rows = rows.filter((row) => !is(call)(row) && !isOfScript(call)(row));
      }),
  });
});
