import type { EngineId, EngineSessionId, UsageByModel } from "@loft/domain/Engine";
import type { ModelId } from "@loft/domain/Model";
import type { ProjectId } from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { ModelFailed } from "./Models.ts";

/** A session of the engine that goes on, which knows the conversation up to some place. */
export interface OldSession {
  readonly id: EngineSessionId;
  /** What was said since that it does not know. */
  readonly missed: ReadonlyArray<Thread.Item>;
  /** How many tokens it had in its context last; `null` where nobody knows. */
  readonly context: number | null;
}

export interface RecordRoom {
  /** All that it may have, in characters. Without it, as much as the model that goes on has good use for. */
  readonly characters?: number;
  /** What the agent is told of it, in place of the usual. */
  readonly about?: string;
  /** Whether what the conversation began with is told, if it is not among the items. It is, without this. */
  readonly withFirst?: boolean;
}

export interface Recorded {
  readonly text: string;
  /** Whether nothing was left out. */
  readonly isWhole: boolean;
}

/** A text that stands for all that a thread shows up to a position. */
export interface Prepared {
  readonly position: number;
  readonly text: string;
}

/**
 * What the plugin has made of a conversation and keeps beside it, to be used only if somebody wants it. It goes with the
 * thread, and after an edit it counts only as far as the thread still shows what it stands for.
 */
export interface PreparedTexts {
  /** Its own, the one that reaches the furthest first. */
  readonly all: Effect.Effect<ReadonlyArray<Prepared>>;
  /** In the place of one with the same position. */
  readonly keep: (prepared: Prepared) => Effect.Effect<void>;
}

/** A conversation that goes on in a session that does not know it, or not all of it. */
export interface Conversation {
  readonly threadId: Thread.ThreadId;
  readonly projectId: ProjectId;
  readonly title: string;
  /** What goes on. `room` is how many tokens a conversation can have there; `null` where nobody knows. */
  readonly target: { readonly engine: EngineId; readonly model: ModelId; readonly room: number | null };
  /** All that the thread shows, whole, oldest first. `sinceSummary` has what is left of it after a summary. */
  readonly items: ReadonlyArray<Thread.Item>;
  /** The last one first. */
  readonly sessions: ReadonlyArray<OldSession>;
  /**
   * Writes a conversation down as Loft does it, by the rules in `docs/internals/context.md`; nothing if nothing is for
   * an agent.
   */
  readonly recordOf: (items: ReadonlyArray<Thread.Item>, room?: RecordRoom) => Recorded | undefined;
}

/** The same as a way of a plugin gets it. */
export interface HandoverRequest extends Conversation {
  readonly prepared: PreparedTexts;
}

/** What a way takes, more or less, without what every session begins with. In tokens. */
export interface Takes {
  /** What the model that goes on reads. */
  readonly reads: number;
  /** What others are asked for it. The thread shows then that it is at work. */
  readonly asks?: ReadonlyArray<{ readonly model: ModelId; readonly input: number; readonly output: number }>;
  /** For the app's half, to say what it does here. */
  readonly details?: Schema.Json;
}

interface Made {
  /** For the note in the thread, and what shows the text: for the app's half. */
  readonly details?: Schema.Json;
  /** What models took for it, for the note. `Models` has counted it. */
  readonly used?: UsageByModel;
}
export type Beginning =
  | (Made & { readonly _tag: "Text"; readonly text: string })
  /** The old session goes on, and reads this with its next message. */
  | (Made & { readonly _tag: "Return"; readonly sessionId: EngineSessionId; readonly missed: string | undefined });

/** A way to hand a conversation over, as Loft has it: `makeWay` makes one. */
export interface HandoverStrategy<Request = HandoverRequest> {
  /** Names it among those of the plugin. */
  readonly id: string;
  /** In a word, for people. It is kept with the note, for when the plugin is off. */
  readonly name: string;
  readonly takes: (request: Request, options: Schema.Json) => Effect.Effect<Takes | undefined>;
  readonly make: (request: Request, options: Schema.Json) => Effect.Effect<Beginning, ModelFailed>;
}

export interface WayOptions<Options, Request> extends Pick<HandoverStrategy, "id" | "name"> {
  /**
   * What can be set of it, as JSON, in the settings and for a single time. The app's half has a form for it. An empty
   * object has to be good: it is what there is when nobody has said anything, or something that cannot be read.
   */
  readonly options: Schema.Codec<Options, Schema.Json>;
  /** Asked before a person decides, so it should ask no model. Nothing where it cannot be done. */
  readonly takes: (request: Request, options: Options) => Effect.Effect<Takes | undefined>;
  /** When it fails, breaks or takes more than three minutes, the agent gets the record. */
  readonly make: (request: Request, options: Options) => Effect.Effect<Beginning, ModelFailed>;
}

export function makeWay<Options, Request = HandoverRequest>({
  id,
  name,
  options,
  takes,
  make,
}: WayOptions<Options, Request>): HandoverStrategy<Request> {
  const decode = Schema.decodeUnknownOption(options);
  const decodeUsual = Schema.decodeUnknownEffect(options);
  const read = (said: Schema.Json) =>
    Option.match(decode(said), {
      onNone: () => Effect.orDie(decodeUsual({})),
      onSome: Effect.succeed,
    });
  return {
    id,
    name,
    takes: (request, said) => Effect.flatMap(read(said), (value) => takes(request, value)),
    make: (request, said) => Effect.flatMap(read(said), (value) => make(request, value)),
  };
}
