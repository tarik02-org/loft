import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** Why a plugin did not get what it works with, for people. */
export class SetupFailed extends Schema.TaggedError<SetupFailed>()("SetupFailed", { detail: Schema.String }) {
  override get message(): string {
    return this.detail;
  }
}

/** For a plugin that works with a program which does not come with it, and which it gets by itself. */
export class Setup extends Context.Service<
  Setup,
  {
    /**
     * Gets the program and adds what needs it, while the plugin runs already: so fork it. People see on the plugin's row
     * how far it is, by the part that `tell` is given, from 0 to 1. If it fails they see why, and it is done again when
     * they say so, or after an hour. Agents that work with the plugin's engine wait for it, unless it has failed.
     */
    readonly run: <R>(
      work: (tell: (part: number) => Effect.Effect<void>) => Effect.Effect<void, SetupFailed, R>,
    ) => Effect.Effect<void, never, R>;
  }
>()("@loft/plugin/server/Setup") {}
