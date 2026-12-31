import * as Schema from "effect/Schema";

// What a value may be, said once: a schema is made from it, and a field of a form gets it as its properties.

/** The least and the most of a whole number. */
export interface Span {
  readonly min: number;
  readonly max: number;
}
export const wholeIn = ({ min, max }: Span) => Schema.Int.check(Schema.isBetween({ minimum: min, maximum: max }));

/** How a name is written. */
export interface NameShape {
  /** Of all of it, in the words of browsers, where `-` in brackets is `\-`. */
  readonly pattern: string;
  readonly maxLength: number;
  /** What a person reads of the pattern. */
  readonly title: string;
}
export const nameIn = ({ pattern, maxLength }: NameShape) =>
  Schema.String.check(Schema.isPattern(new RegExp(`^(?:${pattern})$`)), Schema.isMaxLength(maxLength));

/** A word that others name a thing by. */
export const slugOf = (maxLength: number): NameShape => ({
  pattern: "[a-z0-9][a-z0-9\\-]*",
  maxLength,
  title: "Small letters, digits and dashes",
});

/** The ID of a plugin, and of what plugins give IDs to: engines, kinds of hosts and of equipment, services. */
export const PLUGIN_ID = "[a-z][a-z0-9-]{0,30}";
