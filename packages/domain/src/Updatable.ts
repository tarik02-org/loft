import * as Schema from "effect/Schema";

import { SettingsPlace } from "./SettingsPlace.ts";
import { UpdateMode } from "./Update.ts";

// All that Loft works with and that gets newer versions: itself, plugins, and programs on other machines.

/** How a newer version gets there. */
export const UpdateWay = Schema.Union([
  /** Loft does it once somebody presses. */
  Schema.TaggedStruct("Press", {}),
  /** A person runs this on the machine that it is on. */
  Schema.TaggedStruct("Command", { text: Schema.String }),
  /** The same with a script that Loft gives out: for `scriptCommand` of `ownTls.ts`. */
  Schema.TaggedStruct("Script", {
    path: Schema.String,
    pin: Schema.NullOr(Schema.String),
    /** It is for PowerShell. */
    isForWindows: Schema.optionalKey(Schema.Literal(true)),
  }),
  /** A person has something to look at or to say first, at its `place`. */
  Schema.TaggedStruct("Look", {}),
]);
export type UpdateWay = typeof UpdateWay.Type;

/** What becomes of it now, as somebody has pressed or it goes by itself. */
export const UpdateDoing = Schema.Union([
  /** For so many agents that would lose something. */
  Schema.TaggedStruct("Waiting", { agents: Schema.Int }),
  /** Its step for people, `Downloading`, and how much of that is done, from 0 to 1, where somebody knows. */
  Schema.TaggedStruct("Going", { step: Schema.String, part: Schema.NullOr(Schema.Finite) }),
  /** It goes on once something has happened, in words for people: `Installs when the computer is back`. */
  Schema.TaggedStruct("Later", { when: Schema.String }),
]);
export type UpdateDoing = typeof UpdateDoing.Type;

/** By its kind and its own ID there: `link/<environment>`. */
export const UpdatableId = Schema.NonEmptyString.pipe(Schema.brand("UpdatableId"));
export type UpdatableId = typeof UpdatableId.Type;
export const updatableId = (kind: string, id: string): UpdatableId => UpdatableId.make(`${kind}/${id}`);

/** The kinds that are Loft's own. */
export const LOFT_ITSELF = "loft";
export const LINKS = "link";
export const PLUGINS = "plugins";
export const SKILLS = "skills";
export const HARNESSES = "harnesses";
export const TEMPLATES = "templates";

export const ReleaseNotes = Schema.Struct({
  changes: Schema.String,
  page: Schema.optionalKey(Schema.String),
});
export type ReleaseNotes = typeof ReleaseNotes.Type;

export const notesOf = (
  changes: string | null | undefined,
  page: string | null | undefined,
): ReleaseNotes | undefined =>
  changes?.trim() ? { changes, ...(page === undefined || page === null ? {} : { page }) } : undefined;

export const Updatable = Schema.Struct({
  id: UpdatableId,
  kind: Schema.String,
  name: Schema.String,
  /** What it is on, if there can be several. */
  at: Schema.NullOr(Schema.String),
  version: Schema.String,
  /** `null` if it is up to date, as far as Loft knows. */
  newer: Schema.NullOr(Schema.String),
  waitMillis: Schema.optionalKey(Schema.Finite),
  isPinned: Schema.optionalKey(Schema.Literal(true)),
  notes: Schema.optionalKey(ReleaseNotes),
  /** Set if nobody has tried the newer one with this Loft. */
  isUntested: Schema.optionalKey(Schema.Literal(true)),
  /** Where it is at home in the settings. */
  place: Schema.NullOr(SettingsPlace),
  way: UpdateWay,
  doing: Schema.NullOr(UpdateDoing),
  /** Why it did not work the last time, in words for people. */
  problem: Schema.NullOr(Schema.String),
});
export type Updatable = typeof Updatable.Type;

export const UpdatableKind = Schema.Struct({
  id: Schema.String,
  /** For people, in the plural. */
  title: Schema.String,
  /** `varies` where each has a word of its own, and they are not the same. */
  mode: Schema.Union([UpdateMode, Schema.Literal("varies")]),
  /** Set if only a person has one updated, each time. */
  isByHand: Schema.optionalKey(Schema.Literal(true)),
});
export type UpdatableKind = typeof UpdatableKind.Type;

export const Updatables = Schema.Struct({
  kinds: Schema.Array(UpdatableKind),
  things: Schema.Array(Updatable),
});
export type Updatables = typeof Updatables.Type;

/** Whether it goes with all others: what a person has to look at first does not. */
export const goesWithAll = ({ kind, newer, way, isUntested, doing, isPinned }: Updatable): boolean =>
  kind !== SKILLS &&
  isPinned !== true &&
  newer !== null &&
  way._tag === "Press" &&
  isUntested !== true &&
  doing === null;
