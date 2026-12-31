import { EngineSessionId } from "@loft/domain/Engine";
import type { ModelId } from "@loft/domain/Model";
import { waitFor, waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type {
  Engine,
  EngineEvent,
  EngineLive,
  NewMessage,
  OpenOptions,
  SessionSettings,
  Sink,
  Work,
} from "../Engine.ts";

// What tests of an engine need in place of Loft.

/** What Loft would keep, in memory. */
export const makeKept = () => {
  const events: Array<EngineEvent> = [];
  const lives: Array<EngineLive> = [];
  const works: Array<Work> = [];
  const record = (told: ReadonlyArray<EngineEvent>) => Effect.sync(() => void events.push(...told));
  const sink: Sink = {
    record,
    inTransaction: { guard: Effect.void, record },
    live: (live) => Effect.sync(() => void lives.push(live)),
    measured: (work) => Effect.sync(() => void works.push(work)),
  };
  return {
    events,
    lives,
    works,
    sink,
    /** Each thing once, as Loft writes it. */
    once: () => {
      const names = new Set<string>();
      return events.filter((event) => {
        if (!("nativeId" in event)) {
          return true;
        }
        const isNew = !names.has(event.nativeId);
        names.add(event.nativeId);
        return isNew;
      });
    },
    items: () => events.flatMap((event) => (event._tag === "Item" ? [event.content] : [])),
    /** What the engine calls its session. */
    native: () => events.flatMap((event) => (event._tag === "Opened" ? [event.native] : []))[0] ?? "",
  };
};
export type Kept = ReturnType<typeof makeKept>;

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
/** What the stand-ins for a model take for a call of a tool. */
export const call = (name: string, input: object = {}): string => `! ${name} ${toJson(input)}`;

export const until = (what: string, isSo: () => boolean) => Effect.sync(isSo).pipe(waitUntil(what, (so) => so));

export const settingsFor = (model: ModelId): SessionSettings => ({
  model: { id: model, window: null, longestInput: null, longestAnswer: null, price: null },
  effort: null,
  compactAt: null,
  maxSteps: null,
  options: {},
  instructions: "Be kind.",
});

const newId = (): string => globalThis.crypto.randomUUID();
export const newSession = () => EngineSessionId.make(newId());

/** A session that is new unless it is said otherwise. It closes with the scope, and there is a way to say something in it. */
export const begin = Effect.fnUntraced(function* (
  engine: Pick<Engine, "open">,
  kept: Kept,
  { settings, ...options }: Partial<OpenOptions> & { readonly settings: SessionSettings },
) {
  const session = yield* engine.open({
    id: newSession(),
    from: { _tag: "New", seed: undefined },
    unsure: { messages: [], items: [] },
    tools: [],
    toolsets: [],
    sink: kept.sink,
    ...options,
  });
  yield* session.configure(settings);
  const submit = (text: string, id = newId(), images: NewMessage["images"] = []) =>
    session.submit({ id, text, images });
  const say = (text: string, id?: string, images?: NewMessage["images"]) =>
    Effect.andThen(submit(text, id, images), session.settled).pipe(waitFor("the end of the turn"));
  return { session, submit, say };
});
