import type { EngineInfo } from "@loft/domain/Engine";
import { readForm } from "@loft/domain/formFields";
import type { Setup } from "@loft/domain/Profile";
import type { FormField } from "@loft/domain/Request";
import * as Record from "effect/Record";
import { capitalize } from "effect/String";

/** `keepRecentTokens` is "Keep recent tokens", where the engine has no words for it. */
export const labelFor = (name: string): string =>
  capitalize(name.replace(/(?<=[a-z])[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`));

/** A form out of what an engine says of its options. A kind that it cannot ask for is not shown, and what it has stays. */
export const fieldsOf = ({ options }: Pick<EngineInfo, "options">): ReadonlyArray<FormField> =>
  readForm(options, { named: labelFor }).fields.filter(({ type }) => type._tag !== "Choice" || !type.several);

type Options = Setup["options"];

/** The options once a field says something else. What is empty is the engine's to decide. */
export const withOption = (options: Options, { name, type }: FormField, written: string): Options => {
  const others = Record.remove(options, name);
  if (written === "") {
    return others;
  }
  const value = type._tag === "Boolean" ? written === "true" : type._tag === "Number" ? Number(written) : written;
  return { ...others, [name]: value };
};
