import type { ReleaseNotes, UpdateDoing, UpdateWay } from "@loft/domain/Updatable";
import type { SettingsPlace } from "@loft/domain/SettingsPlace";
import type { ReleaseInfo, UpdateMode } from "@loft/domain/Update";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Opening } from "../Opening.ts";

/** Why the newer version is not there, in words for a person. The one before is back then, or the words say so. */
export class UpdateFailed extends Schema.TaggedError<UpdateFailed>()("UpdateFailed", { detail: Schema.String }) {
  override get message(): string {
    return this.detail;
  }
}

/** Tells how far it is: a step for people, such as `Downloading`, and how much of that is done, from 0 to 1. */
export type TellStep = (step: string, part?: number) => Effect.Effect<void>;

/** One thing that can have a newer version. */
export interface UpdatableThing {
  /** Within its kind. The same after a restart. */
  readonly id: string;
  readonly name: string;
  /** What it is on, if there can be several. */
  readonly at?: string;
  readonly version: string;
  /** Left out if it is up to date. */
  readonly newer?: string | undefined;
  readonly release?: ReleaseInfo | undefined;
  readonly updatesItself?: boolean | undefined;
  /** Markdown of the newer version, if its source says what changed. */
  readonly notes?: ReleaseNotes | undefined;
  /** Set if the newer one was not tried with this version of Loft. */
  readonly isUntested?: true;
  /** Where it is at home in the settings. */
  readonly place?: SettingsPlace;
  /** How many agents would lose something now. A press waits until there are none; without it, for nobody. */
  readonly agents?: Effect.Effect<number>;
  /**
   * Has the newer version take the place of the one there. Returns once that one runs, or was asked for by something that
   * tells the rest by `doing`. Or how a person does it themselves, where Loft cannot.
   */
  readonly update: ((tell: TellStep) => Effect.Effect<void, UpdateFailed>) | Exclude<UpdateWay, { _tag: "Press" }>;
  /** For what goes on by itself, and remembers that itself. */
  readonly doing?: UpdateDoing | undefined;
  /** Why it did not work the last time, where something else remembers that. */
  readonly problem?: string | undefined;
}

/** Things of one kind, for which people say together whether they update by themselves. */
export interface KindOfThings {
  /** The plugin's own ID, or one that begins with it. */
  readonly id: string;
  /** For people, in the plural: `Sandbox servers`. */
  readonly title: string;
  /** Set if a newer one never goes there by itself, so that nobody can choose that. */
  readonly isByHand?: true;
  /** Asked each time that somebody looks, so it answers from what is known already. */
  readonly all: Effect.Effect<ReadonlyArray<UpdatableThing>>;
  /** Looks for newer versions now, where that takes a request to somebody. */
  readonly check?: Effect.Effect<void>;
  /** For a kind that has settings of its own for that, and does itself what they say. */
  readonly mode?: {
    readonly now: Effect.Effect<UpdateMode | "varies">;
    readonly say: (mode: UpdateMode) => Effect.Effect<void>;
  };
}

/**
 * Has things of a plugin be in the list of updates. Loft does the rest: the button, that it waits for agents, that only one
 * goes at a time for each thing, what people have chosen, and that they are told.
 */
export class Updatables extends Opening<
  Updatables,
  KindOfThings,
  {
    /** Has pages read the list again, as something has another version by now. After an update from there nobody has to. */
    readonly changed: Effect.Effect<void>;
  }
>()("@loft/plugin/server/Updatables") {}
