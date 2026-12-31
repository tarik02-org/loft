import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { ScriptJournal } from "./ScriptJournal.ts";
import type { ScriptId } from "./ScriptJournal.ts";
import type { CallAnswer, MadeCall, ScriptStart } from "./ScriptVm.ts";

interface Script {
  readonly start: ScriptStart;
  readonly calls: Map<number, MadeCall & { readonly answer?: CallAnswer & { readonly place: number } }>;
}

const Json = Schema.fromJsonString(Schema.Json);
const [encode, decode] = [Schema.encodeSync(Json), Schema.decodeSync(Json)];
/** As it comes back from where it is stored. */
const stored = (value: Schema.Json) => decode(encode(value));
const keyOf = ({ threadId, callId }: ScriptId) => `${threadId} ${callId}`;

/** `ScriptJournal` in memory, for these threads. Of a transaction that fails, what it was given stays. */
export const scriptJournalTest = (threads: ReadonlySet<ThreadId>) =>
  Layer.sync(ScriptJournal, () => {
    const scripts = new Map<string, Script>();
    const noSuch = Effect.die(new Error("There is no such thread, or no such script"));

    const find = (id: ScriptId) =>
      Effect.sync(() => {
        const script = scripts.get(keyOf(id));
        if (script === undefined) {
          return undefined;
        }
        const calls = [...script.calls.values()].toSorted((one, other) => one.n - other.n);
        return {
          start: script.start,
          made: calls.map(({ n, name, input }) => ({ n, name, input })),
          answers: calls
            .flatMap(({ answer }) => (answer === undefined ? [] : [answer]))
            .toSorted((one, other) => one.place - other.place)
            .map(({ place: _place, ...answer }) => answer),
        };
      });

    return ScriptJournal.of({
      all: Effect.sync(() => [...scripts.values()]),
      find,
      open: (id, start) =>
        Effect.suspend(() => {
          if (!threads.has(id.threadId)) {
            return noSuch;
          }
          if (!scripts.has(keyOf(id))) {
            scripts.set(keyOf(id), { start, calls: new Map() });
          }
          return find(id);
        }),
      made: (id, calls) =>
        Effect.suspend(() => {
          const script = scripts.get(keyOf(id));
          if (script === undefined) {
            return calls.length === 0 ? Effect.void : noSuch;
          }
          for (const { n, name, input } of calls.filter((call) => !script.calls.has(call.n))) {
            script.calls.set(n, { n, name, input: stored(input) });
          }
          return Effect.void;
        }),
      answered: (id, answers, after) =>
        Effect.sync(() => {
          const calls = scripts.get(keyOf(id))?.calls;
          for (const [index, answer] of answers.entries()) {
            const call = calls?.get(answer.n);
            if (call !== undefined) {
              const place = after + index + 1;
              calls?.set(answer.n, { ...call, answer: { ...answer, value: stored(answer.value), place } });
            }
          }
        }),
      hide: (id, hidden) =>
        Effect.sync(() => {
          const calls = scripts.get(keyOf(id))?.calls;
          for (const { answer, ...call } of calls?.values() ?? []) {
            const input = hidden(call.input);
            calls?.set(call.n, {
              ...call,
              input,
              ...(answer === undefined ? {} : { answer: { ...answer, value: hidden(answer.value) } }),
            });
          }
        }),
      forget: (id) => Effect.sync(() => void scripts.delete(keyOf(id))),
    });
  });
