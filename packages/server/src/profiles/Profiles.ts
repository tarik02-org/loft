import type { ModelId, Effort, Speed } from "@loft/domain/Model";
import type { NotFound, Rejected } from "@loft/domain/error";
import type { EngineId } from "@loft/domain/Engine";
import type { Chosen, Profile, ProfileId, SaveProfile, Setup } from "@loft/domain/Profile";
import type { Resolved } from "@loft/domain/Settings";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** What a thread works with, once it is known which model that is. */
export type Choice = {
  readonly model: ModelId;
  readonly effort: Effort | null;
  readonly speed?: Speed;
} & (
  | {
      /** None if nothing offers the model now, or nothing that may run it there. */
      readonly engine: EngineId | null;
      /** How much of the window is used; what settings say without it. */
      readonly context: number | null;
      /** For how long the provider keeps the conversation, in minutes; what settings say without it. */
      readonly cache: number | null;
      readonly profileId: null;
      readonly setup: null;
    }
  | {
      readonly engine: EngineId;
      /** The profile says it. */
      readonly context: null;
      readonly cache: null;
      readonly profileId: ProfileId;
      readonly setup: Setup;
    }
);

/** What goes with a plain model, and where it is chosen. */
export interface PlainChoice {
  /** Only a new thread takes a turn in a balanced pool, never a preview. */
  readonly starting?: boolean;
  readonly settings: Resolved;
  readonly engine?: EngineId | undefined;
  /** That of the thread so far, which stays if it may run the model and settings name none for it. */
  readonly preferred?: EngineId | null | undefined;
  readonly effort: Effort | null;
  readonly speed?: Speed | undefined;
  readonly context?: number | null | undefined;
  readonly cache?: number | null | undefined;
  /** Of several targets, one whose model this vendor did not make goes first. */
  readonly otherThan?: string | undefined;
}

/** Engines and models with how they work, by names. */
export class Profiles extends Context.Service<
  Profiles,
  {
    readonly list: Effect.Effect<ReadonlyArray<Profile>>;
    readonly create: (input: SaveProfile, newId?: string) => Effect.Effect<Profile, Rejected>;
    /** Threads that have it are changed with it, and say so with their next message. */
    readonly update: (id: ProfileId, input: SaveProfile) => Effect.Effect<Profile, NotFound | Rejected>;
    /** Threads that have it keep what it said. */
    readonly remove: (id: ProfileId) => Effect.Effect<void>;
    /** What a thread gets that is given a profile, or a model. */
    readonly choose: (chosen: Chosen, plain: PlainChoice) => Effect.Effect<Choice, NotFound>;
  }
>()("@loft/server/profiles/Profiles") {}
