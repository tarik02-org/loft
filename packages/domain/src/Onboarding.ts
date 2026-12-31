import * as Schema from "effect/Schema";

// What an app leads somebody through as they start it for the first time. Any app of Loft may go by it: how a step is
// drawn, and what is done in it, is the app's. A new step is a line in `STEPS`, and touches no other.

interface Step<State> {
  readonly state: Schema.Codec<State, Schema.Json>;
  /** What it begins with. */
  readonly first: State;
  /** Whether there is nothing left to do in it. */
  readonly isDone: (state: State) => boolean;
}
const step = <State>(of: Step<State>): Step<State> => of;

const WhereState = Schema.Union([
  Schema.TaggedStruct("Asking", {}),
  /** On this computer. It goes on from there until Loft runs, also after a new start of the app. */
  Schema.TaggedStruct("Here", {}),
  /** On a server, whose address is still to be said. */
  Schema.TaggedStruct("There", {}),
  Schema.TaggedStruct("Done", {}),
]);
export type WhereState = typeof WhereState.Type;

const STEPS = {
  /** Where Loft runs. */
  where: step({ state: WhereState, first: { _tag: "Asking" }, isDone: ({ _tag }: WhereState) => _tag === "Done" }),
};
type Steps = typeof STEPS;
export type StepId = keyof Steps;
export type StateOf<Id extends StepId> = Steps[Id]["first"];

/** In the order in which they come. */
export const ORDER: ReadonlyArray<StepId> = ["where"];

/** How far somebody is. A step that is not in it has not begun. */
export const Onboarding = Schema.Struct({ where: Schema.optionalKey(STEPS.where.state) });
export type Onboarding = typeof Onboarding.Type;

export const stateIn = <Id extends StepId>(onboarding: Onboarding, id: Id): StateOf<Id> =>
  onboarding[id] ?? STEPS[id].first;

/** The one to show now; nothing once all are done. */
export const nextIn = (onboarding: Onboarding): StepId | undefined =>
  ORDER.find((id) => !STEPS[id].isDone(stateIn(onboarding, id)));
