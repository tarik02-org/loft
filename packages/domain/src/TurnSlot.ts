import * as Schema from "effect/Schema";

import { ModelId, partsOf } from "./Model.ts";

/** How many subagents of one thread may be in a turn at once. */
export const SUBAGENTS_AT_ONCE = 5;

const Most = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 }));
/** How many turns may be at work at a provider, whoever they are for. Without a number there is no limit. */
export const TurnLimits = Schema.Struct({
  all: Schema.optionalKey(Most),
  /** The same of single models, by the provider's names for them. */
  models: Schema.Record(Schema.String, Most),
});
export type TurnLimits = typeof TurnLimits.Type;
export const NO_TURN_LIMITS: TurnLimits = { models: {} };

/**
 * - `back`: it was at work, and its calls are done.
 * - `person`: a person has written there.
 * - `others`: agents, automations and programs.
 */
const TurnFor = Schema.Literals(["back", "person", "others"]);
export type TurnFor = typeof TurnFor.Type;

/** A turn where a limit counts. */
export const TurnSlot = Schema.Struct({
  model: ModelId,
  /** With `rests` its model is asked nothing: its calls take long, and the slot is free for others. */
  state: Schema.Literals(["waits", "works", "rests"]),
  turnFor: TurnFor,
  /** When it was asked for, in milliseconds since the epoch. */
  since: Schema.Finite,
});
export type TurnSlot = typeof TurnSlot.Type;

export interface SlotOfThread<Id extends string = string> extends TurnSlot {
  readonly id: Id;
  readonly parentId: Id | null;
}

/** Why a turn waits, and for which of the others. */
export interface InTheWay<Id extends string = string> {
  readonly by: "provider" | "model" | "subagents";
  readonly most: number;
  readonly atWork: ReadonlyArray<Id>;
}

/** What one that waits is told of the others. */
export const TurnLine = Schema.Struct({
  by: Schema.Literals(["provider", "model", "subagents"]),
  most: Schema.Int,
  atWork: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String })),
  /** How many of its provider come before it. */
  ahead: Schema.Int,
});
export type TurnLine = typeof TurnLine.Type;

type LimitsOf = (provider: string) => TurnLimits | undefined;

/** What keeps a turn from a slot now; nothing if one is free. */
export function inTheWay<Id extends string>(
  slot: SlotOfThread<Id>,
  all: ReadonlyArray<SlotOfThread<Id>>,
  limitsOf: LimitsOf,
): InTheWay<Id> | undefined {
  const { provider, name } = partsOf(slot.model);
  const limits = limitsOf(provider) ?? NO_TURN_LIMITS;
  const others = all.filter(({ id }) => id !== slot.id);
  const working = others.filter((one) => one.state === "works" && partsOf(one.model).provider === provider);
  const full = (by: InTheWay["by"], most: number | undefined, of: ReadonlyArray<SlotOfThread<Id>>) =>
    most !== undefined && of.length >= most ? { by, most, atWork: of.map(({ id }) => id) } : undefined;

  // One that comes back was among them all the time.
  const siblings =
    slot.parentId === null || slot.turnFor === "back"
      ? []
      : others.filter((one) => one.parentId === slot.parentId && (one.state !== "waits" || one.turnFor === "back"));
  return (
    full("subagents", SUBAGENTS_AT_ONCE, siblings) ??
    full("provider", limits.all, working) ??
    full(
      "model",
      limits.models[name],
      working.filter(({ model }) => model === slot.model),
    )
  );
}

const ORDER: ReadonlyArray<TurnFor> = TurnFor.literals;
/** Those that wait, the next one first. */
export const inLine = <Id extends string>(all: ReadonlyArray<SlotOfThread<Id>>): ReadonlyArray<SlotOfThread<Id>> =>
  all
    .filter(({ state }) => state === "waits")
    .toSorted(
      (one, other) =>
        ORDER.indexOf(one.turnFor) - ORDER.indexOf(other.turnFor) ||
        one.since - other.since ||
        one.id.localeCompare(other.id),
    );

/** Those that may go to work now. One that waits for a model holds up none that need another. */
export function givenSlots<Id extends string>(
  all: ReadonlyArray<SlotOfThread<Id>>,
  limitsOf: LimitsOf,
): ReadonlyArray<Id> {
  let now = all;
  const given: Array<Id> = [];
  for (const slot of inLine(all)) {
    if (inTheWay(slot, now, limitsOf) === undefined) {
      now = [...now.filter(({ id }) => id !== slot.id), { ...slot, state: "works" }];
      given.push(slot.id);
    }
  }
  return given;
}
