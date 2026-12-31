import type * as Thread from "@loft/domain/Thread";
import { factsOf } from "@loft/domain/ToolFacts";
import type { ToolFacts } from "@loft/domain/ToolFacts";
import * as Effect from "effect/Effect";

import type { EngineEvent, OpenOptions } from "../Engine.ts";
import type { Answered } from "../Tool.ts";

/** What a session of the simple engine knows, one thing after another. */
export type Entry =
  /** What it was told as it began, which nobody has sent. */
  | { readonly kind: "seed"; readonly id: string; readonly text: string }
  | {
      readonly kind: "message";
      readonly id: string;
      readonly messageId: string;
      readonly text: string;
      /** How many came with it. */
      readonly images: number;
    }
  | { readonly kind: "answer"; readonly id: string; readonly text: string; readonly call?: Thread.ToolCall }
  | {
      readonly kind: "result";
      readonly id: string;
      readonly call: Thread.ToolCall;
      readonly text: string;
      readonly isError: boolean;
      readonly facts: ToolFacts;
      readonly images: number;
    };
type Told = Exclude<Entry, { readonly kind: "seed" }>;
/** One that has no name yet. */
export type NewEntry = Told extends infer One ? (One extends Told ? Omit<One, "id"> : never) : never;

/** What outlives the program, by the names of sessions. */
export type SimpleStore = Map<string, ReadonlyArray<Entry>>;

const newId = () => globalThis.crypto.randomUUID();

export const resultOf = (call: Thread.ToolCall, { output, isError }: Answered) =>
  ({
    kind: "result",
    call,
    text: output.text,
    facts: factsOf(output),
    isError,
    images: output.images?.length ?? 0,
  }) satisfies NewEntry;

const eventOf = (entry: Told, isStopped: boolean): EngineEvent => {
  const { id: nativeId, text } = entry;
  const stopped = isStopped ? { stopped: true as const } : {};
  switch (entry.kind) {
    case "message":
      return { _tag: "Taken", messageId: entry.messageId, nativeId };
    case "answer":
      return {
        _tag: "Item",
        nativeId,
        content: {
          _tag: "Assistant",
          text,
          thinking: "",
          toolCalls: entry.call === undefined ? [] : [entry.call],
          error: null,
          ...stopped,
        },
      };
    case "result": {
      const { call, facts, isError } = entry;
      return {
        _tag: "Item",
        nativeId,
        content: { _tag: "ToolResult", callId: call.callId, name: call.name, text, ...facts, isError, ...stopped },
      };
    }
  }
};

interface TranscriptOptions {
  readonly store: SimpleStore;
  /** `late`: what a step did is in the store only once the next one begins. */
  readonly keeps: "at once" | "late";
  readonly native: string;
  readonly from: OpenOptions["from"];
}

/** The records of a session, which are in the store only now and then. Nothing if it goes on from one that is not there. */
export const makeSimpleTranscript = ({ store, keeps, native, from }: TranscriptOptions) => {
  const known = from._tag === "New" ? [] : store.get(from.native);
  if (known === undefined) {
    return undefined;
  }
  let entries = from._tag === "Fork" ? known.slice(0, known.findIndex((entry) => entry.id === from.at) + 1) : known;
  if (from._tag === "New" && from.seed !== undefined && !store.has(native)) {
    entries = [{ id: newId(), kind: "seed", text: from.seed }];
  }
  const save = Effect.sync(() => {
    store.set(native, entries);
  });
  return {
    save,
    all: () => entries,
    /** What it is called by, and by Loft. */
    names: new Set(entries.flatMap((entry) => [entry.id, ...(entry.kind === "message" ? [entry.messageId] : [])])),
    /** Answers with what Loft is to be told of it. */
    add: Effect.fnUntraced(function* (entry: NewEntry, isStopped = false) {
      const whole: Told = { ...entry, id: newId() };
      entries = [...entries, whole];
      if (keeps === "at once") {
        yield* save;
      }
      return eventOf(whole, isStopped);
    }),
  };
};
