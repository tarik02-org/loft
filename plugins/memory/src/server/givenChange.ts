import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { MemoryId, MemoryType } from "../Memory.ts";
import type { MemoryChange } from "../Memory.ts";
import type { Reach } from "./Memories.ts";
import { placeFrom, ScopeName, Where } from "./targets.ts";

const Name = Schema.String.annotate({
  description: "Such as test-database",
});
const Description = Schema.String.annotate({
  description: "One line, up to 150 characters, by which a later conversation decides whether to read it",
});
const Type = MemoryType.annotate({
  description:
    "user: who the person is; feedback: a correction, or a way of working they confirmed; project: ongoing work, decisions, constraints; reference: where something is",
});
const Body = Schema.String.annotate({
  description: "One fact, with dates as 2026-01-31; for feedback and project also why, and how to apply it",
});
const Origin = Schema.String.annotate({
  description: "Why it is worth keeping: the person's own words as they wrote them, or else what you saw",
});
export const Id = MemoryId.annotate({ description: "As `memory_get` answers it" });
export const Version = Schema.Int.annotate({
  description: "As you read it",
});

export const SaveInput = Schema.Struct({
  id: Schema.optionalKey(
    MemoryId.annotate({
      description: "The one to change, where what you leave out stays; a new one without it",
    }),
  ),
  version: Schema.optionalKey(Version),
  name: Schema.optionalKey(Name),
  description: Schema.optionalKey(Description),
  type: Schema.optionalKey(Type),
  body: Schema.optionalKey(Body),
  origin: Schema.optionalKey(Origin),
  ...Where,
});

/** One shape for all, as not every provider takes a choice between several. */
export const ChangeInput = Schema.Struct({
  op: Schema.Literals(["create", "update", "merge", "delete"]).annotate({
    description:
      "create and merge need name, description, type and body, and merge the memories, of which the first becomes that and the others go; update and delete need id and version",
  }),
  memories: Schema.optionalKey(Schema.Array(Schema.Struct({ id: MemoryId, version: Schema.Int }))),
  // What each is, `memory_save` says.
  id: Schema.optionalKey(MemoryId),
  version: Schema.optionalKey(Schema.Int),
  name: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  type: Schema.optionalKey(MemoryType),
  body: Schema.optionalKey(Schema.String),
  origin: Schema.optionalKey(Schema.String),
  scope: Schema.optionalKey(ScopeName),
  of: Schema.optionalKey(Schema.String),
});

const needed = Effect.fnUntraced(function* <Value>(value: Value | undefined, name: string, op: string) {
  return value === undefined ? yield* Tool.failed(`To ${op} a memory, \`${name}\` is needed`) : value;
});

/** What an agent wants changed, once it is known where it works. */
export const changeFrom = Effect.fnUntraced(function* (
  { op, memories = [], id, version, scope, of, origin, ...said }: typeof ChangeInput.Type,
  reach: Reach,
): Effect.fn.Return<MemoryChange, Tool.ToolFailure> {
  const where = { ...(scope === undefined ? {} : { scope }), ...(of === undefined ? {} : { of }) };
  // Another place only if one was named: what is changed stays where it is.
  const moved = scope === undefined && of === undefined ? {} : { scope: yield* placeFrom(where, reach) };
  const why = origin === undefined ? {} : { origin: { text: origin } };
  const read = Effect.gen(function* () {
    return { id: yield* needed(id, "id", op), version: yield* needed(version, "version", op) };
  });
  const whole = Effect.gen(function* () {
    return {
      name: yield* needed(said.name, "name", op),
      description: yield* needed(said.description, "description", op),
      type: yield* needed(said.type, "type", op),
      body: yield* needed(said.body, "body", op),
    };
  });
  switch (op) {
    case "create":
      return { _tag: "Create", ...(yield* whole), ...why, scope: moved.scope ?? (yield* placeFrom(where, reach)) };
    case "update":
      return { _tag: "Update", ...(yield* read), ...said, ...why, ...moved };
    case "merge":
      return {
        _tag: "Merge",
        memories,
        ...(yield* whole),
        ...moved,
      };
    case "delete":
      return { _tag: "Delete", ...(yield* read) };
  }
});
