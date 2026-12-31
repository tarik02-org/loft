import * as Excerpt from "@loft/utils/Excerpt";
import * as JsonText from "@loft/utils/JsonText";
import * as Schema from "effect/Schema";

import { PLUGIN_ID } from "./limits.ts";

/**
 * Somebody, as a service knows them for good. Names and handles change, and may be another's by tomorrow; this does not.
 * Only a plugin that has it from its service may say it. What a text says of who wrote it is no more than its words.
 */
export const Who = Schema.Struct({
  /** `github`, `slack`: what the plugin of the service calls it. */
  service: Schema.String.check(Schema.isPattern(new RegExp(`^${PLUGIN_ID}$`))),
  /** Within what the ID is of one person alone: the address of a host, or the ID of a workspace. */
  place: Schema.NonEmptyString.check(Schema.isMaxLength(500)),
  id: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
});
export type Who = typeof Who.Type;

/** The most characters of a name. */
const LONGEST = 200;
const said = Schema.NonEmptyString.check(Schema.isMaxLength(LONGEST));

/** With what they were called there then. A service that lets nobody keep names is known by the ID alone. */
export const Known = Schema.Struct({
  ...Who.fields,
  /** What others there write to speak of them, without a sign: `anna-k`. */
  handle: Schema.optionalKey(said),
  name: Schema.optionalKey(said),
  /** What people call the place, where that is no address: the name of a workspace. */
  placeName: Schema.optionalKey(said),
  /** Whether it is a program, where the service says so. It is never guessed from a name, and none means that nobody said. */
  isBot: Schema.optionalKey(Schema.Boolean),
  /** Set where the service says that several people write with it, as in the name of a group. */
  isShared: Schema.optionalKey(Schema.Literal(true)),
});
export type Known = typeof Known.Type;

/** Of a message that somebody has only passed on: what the service says of who had written it. */
export const Forwarded = Schema.Struct({
  /** Whose account it is from. */
  writer: Schema.optionalKey(Known),
  /** What whoever wrote it calls themselves, where the service does not say who that is: anybody may be called so. */
  name: Schema.optionalKey(said),
  /** The group or the channel that it is from, as far as the service names it, with where the message opens. */
  from: Schema.optionalKey(
    Schema.Struct({
      name: Schema.optionalKey(said),
      url: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^https:\/\//))),
    }),
  ),
  /** When it was written, and not passed on, in milliseconds since the epoch. */
  at: Schema.optionalKey(Schema.Finite),
  /** What whoever passed it on has written of it themselves: the text begins with that, and quotes the message below. */
  note: Schema.optionalKey(Schema.String),
});
export type Forwarded = typeof Forwarded.Type;

/** Somebody that a call told an agent of, or did something for. */
export const Met = Schema.Struct({
  ...Known.fields,
  /** `given`: the call gave them something to do, such as an issue or a review. */
  how: Schema.Literals(["seen", "given"]),
});
export type Met = typeof Met.Type;

/** The same for the same person, and for nobody else. */
export const whoKey = ({ service, place, id }: Who): string => JsonText.of([service, place, id]);

/** The same person without how they are called, for a service that lets nobody keep that. */
export const withoutNames = <One extends Known>({ handle: _handle, name: _name, ...rest }: One) => rest;

/** Of what a service calls somebody, what there is: an empty name is none, and what is too long is cut. */
export const namesOf = ({
  handle,
  name,
}: {
  readonly handle?: string | null | undefined;
  readonly name?: string | null | undefined;
}): Pick<Known, "handle" | "name"> => ({
  ...(handle === undefined || handle === null || handle === "" ? {} : { handle: Excerpt.clip(handle, LONGEST) }),
  ...(name === undefined || name === null || name === "" ? {} : { name: Excerpt.clip(name, LONGEST) }),
});

/** What to call them where there is nothing better. */
export const calledOf = ({ handle, name, id }: Known): string => name ?? handle ?? id;

/** Whose a message was that somebody passed on, for people. */
export const originalOf = ({ writer, name, from }: Forwarded): string =>
  (writer === undefined ? undefined : calledOf(writer)) ?? name ?? from?.name ?? "somebody";

/** Where they are known, for people. */
export const placeOf = ({ place, placeName }: Known): string => placeName ?? URL.parse(place)?.host ?? place;

/** So that a conversation of a whole village is no burden to the thread that read it. */
const MOST = 200;

/** Each of them once, those that were given something first. */
export function metOnce(all: ReadonlyArray<Met>): ReadonlyArray<Met> {
  const met = new Map<string, Met>();
  for (const one of [...all.filter(({ how }) => how === "given"), ...all]) {
    const key = whoKey(one);
    if (!met.has(key)) {
      met.set(key, one);
    }
  }
  return [...met.values()].slice(0, MOST);
}
