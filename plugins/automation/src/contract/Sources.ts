import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { Rejected } from "@loft/domain/error";
import { Opening } from "@loft/plugin/Opening";
import type { Caller } from "@loft/plugin/server/Caller";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** Something that is in what a source looks at, such as an issue in a search. */
export interface Thing {
  /** The same for good, also once it is called something else or is in another place. No two of a source have the same. */
  readonly id: string;
  /** What the agent is told of it, which takes that for words of strangers. */
  readonly about: Schema.Json;
  /** To be called for each thread that has got it. */
  readonly begun: (threadId: ThreadId) => Effect.Effect<void>;
}

/** Looks at something, so that an automation runs once for each thing that comes into it. `wanted` is what it looks at. */
export interface Source {
  readonly id: string;
  /** What has happened then, for the agent: `something came into a search`. */
  readonly cause: string;
  /** What agents write as `wanted`, for agents. */
  readonly wants: Effect.Effect<string>;
  /** Makes of what an agent has written what is kept. */
  readonly read: (written: Schema.Json) => Effect.Effect<Schema.Json, Rejected, Caller>;
  /** What it looks at, in a line for people. */
  readonly describe: (wanted: Schema.Json) => Effect.Effect<string>;
  /**
   * All that is there now, with what threads of the project may use, the one first that came first. If only some of it
   * is known, that is a problem and no answer: the rest would seem to be gone, and to come in again.
   */
  readonly look: (wanted: Schema.Json, projectId: ProjectId) => Effect.Effect<ReadonlyArray<Thing>, Rejected>;
}

/** Makes one of what knows the form of what it looks at. */
export const makeSource = <Wanted extends Schema.Json>({
  form,
  describe,
  look,
  ...source
}: Pick<Source, "id" | "cause" | "wants"> & {
  readonly form: Schema.Codec<Wanted, Schema.Json>;
  readonly read: (written: Schema.Json) => Effect.Effect<Wanted, Rejected, Caller>;
  readonly describe: (wanted: Wanted) => Effect.Effect<string>;
  readonly look: (wanted: Wanted, projectId: ProjectId) => Effect.Effect<ReadonlyArray<Thing>, Rejected>;
}): Source => {
  const decode = Schema.decodeUnknownEffect(form);
  return {
    ...source,
    describe: (wanted) => decode(wanted).pipe(Effect.orDie, Effect.flatMap(describe)),
    look: (wanted, projectId) =>
      decode(wanted).pipe(
        Effect.catchTag(
          "SchemaError",
          () => new Rejected({ reason: { _tag: "Invalid" }, detail: "This can't be checked" }),
        ),
        Effect.flatMap((known) => look(known, projectId)),
      ),
  };
};

/** Where plugins add what they can look at. */
export class Sources extends Opening<Sources, Source, { readonly all: Effect.Effect<ReadonlyArray<Source>> }>()(
  "automation/Sources",
) {}
