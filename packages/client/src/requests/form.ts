import { CredentialRef } from "@loft/domain/Credential";
import { Level } from "@loft/domain/Level";
import type { FormField, Question, Said } from "@loft/domain/Request";
import { problemWithValue, saysSomething } from "@loft/domain/Request";
import * as Schema from "effect/Schema";

import { HowLong } from "#/requests/longer.ts";
import { fieldTime } from "@loft/utils/wallClock";

// What a person has entered in a form or for the questions of an agent, and the answer that it makes.

/** What is in a form's field now. A number or a time is as it was typed. */
export const Entered = Schema.Union([Schema.String, Schema.Boolean, Schema.Array(Schema.String)]);
export type Entered = typeof Entered.Type;

export function enteredAtFirst(field: FormField): Entered {
  const { type } = field;
  const value = problemWithValue(field, field.default) === undefined ? field.default : undefined;
  switch (type._tag) {
    case "Boolean":
      return value === true;
    case "Number":
      return typeof value === "number" ? String(value) : "";
    case "Text":
      return typeof value !== "string"
        ? ""
        : type.format === "date-time" && value !== ""
          ? fieldTime(Date.parse(value))
          : value;
    case "Choice":
      return type.several
        ? Array.isArray(value)
          ? value.filter((one) => typeof one === "string")
          : []
        : typeof value === "string"
          ? value
          : "";
  }
}

function valueOf({ type }: FormField, entered: Entered): Schema.Json | undefined {
  if (typeof entered !== "string") {
    return typeof entered !== "boolean" && entered.length === 0 ? undefined : entered;
  }
  const text = entered.trim();
  if (text === "") {
    return undefined;
  }
  if (type._tag === "Number") {
    // What is no number stays as it is, to be told so.
    return Number.isFinite(Number(text)) ? Number(text) : text;
  }
  if (type._tag === "Text" && type.format === "date-time") {
    const at = new Date(text);
    return Number.isNaN(at.getTime()) ? text : at.toISOString();
  }
  return type._tag === "Text" && type.format === undefined ? entered : text;
}

/** The form's answer, and what is wrong with it by the name of the field. */
export function filled(fields: ReadonlyArray<FormField>, entered: Readonly<Record<string, Entered>>) {
  const all = fields.map((field) => {
    const value = valueOf(field, entered[field.name] ?? enteredAtFirst(field));
    return { name: field.name, value, problem: problemWithValue(field, value) };
  });
  return {
    values: Object.fromEntries(all.flatMap(({ name, value }) => (value === undefined ? [] : [[name, value]]))),
    problems: new Map(all.flatMap(({ name, problem }) => (problem === undefined ? [] : [[name, problem]]))),
  };
}

/** What somebody has entered for a question of an agent. */
const EnteredSaid = Schema.Struct({
  chosen: Schema.Array(Schema.String),
  words: Schema.String,
  /** Whether the words count: they stay there while something else is chosen in their place. */
  isInWords: Schema.Boolean,
});
export type EnteredSaid = typeof EnteredSaid.Type;
export const NOTHING_SAID: EnteredSaid = { chosen: [], words: "", isInWords: false };

/** What a person has done with a request but not sent. */
export const Draft = Schema.Struct({
  entered: Schema.Record(Schema.String, Entered),
  /** Whether they tried to send it, so what is wrong is shown. */
  tried: Schema.Boolean,
  declining: Schema.Boolean,
  note: Schema.String,
  /** Whether they opened the page they were asked to. */
  opened: Schema.Boolean,
  /** The answer that they chose by its number: by what it is, as another one may have that number by the time of Enter. */
  chosen: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** What they choose in the sentence for longer, while that is open. */
  longer: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        step: Schema.Int,
        place: Schema.String,
        howLong: HowLong,
        level: Schema.optionalKey(
          Schema.Struct({
            source: Level,
            copy: Schema.optionalKey(Schema.String),
            hideOriginal: Schema.optionalKey(Schema.Boolean),
            makeDefault: Schema.optionalKey(Schema.Boolean),
          }),
        ),
      }),
    ),
  ),
  /** Under which name they want a new login to be kept. */
  keptAs: Schema.optionalKey(CredentialRef),
  /** Where they want an agent to begin, one for each folder that it asked for. */
  folders: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
  /** What they make of something that is sent as them, while they are at it. */
  letter: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** What they have entered for questions, in their order. */
  said: Schema.optionalKey(Schema.Array(EnteredSaid)),
  /** The question that they are at. */
  question: Schema.optionalKey(Schema.Int),
  /** The field that they chose in last. */
  at: Schema.optionalKey(Schema.String),
});
export type Draft = typeof Draft.Type;
export const NOTHING_DONE: Draft = { entered: {}, tried: false, declining: false, note: "", opened: false };

/** From more on, choices are not a row each, and have no numbers. */
export const MOST_ROWS = 9;

type ChoiceField = FormField & { readonly type: Extract<FormField["type"], { readonly _tag: "Choice" }> };
const hasRows = (field: FormField): field is ChoiceField =>
  field.type._tag === "Choice" && field.type.options.length <= MOST_ROWS;

/** The field that numbers choose in: where somebody chooses several, or else the first one without an answer. */
export function choosing(fields: ReadonlyArray<FormField>, { entered, at }: Draft): ChoiceField | undefined {
  const choices = fields.filter(hasRows);
  const last = choices.find(({ name }) => name === at);
  const isEmpty = (field: ChoiceField) => (valueOf(field, entered[field.name] ?? enteredAtFirst(field)) ?? "") === "";
  return last?.type.several === true ? last : (choices.find(isEmpty) ?? last ?? choices[0]);
}

/** What is chosen in a field once one more is pressed. One that is pressed again is let go of. */
export function chosenIn({ type }: FormField, value: Entered, id: string): Entered {
  if (type._tag !== "Choice" || !type.several) {
    return value === id ? "" : id;
  }
  const chosen = typeof value === "object" ? value : [];
  return chosen.includes(id) ? chosen.filter((one) => one !== id) : [...chosen, id];
}

/** What is entered once a choice is pressed. One that is pressed again is let go of. */
export function saidWith({ several }: Pick<Question, "several">, said: EnteredSaid, label: string): EnteredSaid {
  const others = said.chosen.filter((one) => one !== label);
  const isLetGo = others.length < said.chosen.length;
  return several
    ? { ...said, chosen: isLetGo ? others : [...others, label] }
    : { ...said, chosen: isLetGo ? [] : [label], isInWords: false };
}

/** The same once something else is written, which takes the place of a choice where only one is taken. */
export function saidInWords({ several }: Pick<Question, "several">, said: EnteredSaid, words: string): EnteredSaid {
  const isInWords = words.trim() !== "";
  return { chosen: isInWords && !several ? [] : said.chosen, words, isInWords };
}

/** The answer as it is sent, with what was chosen in the order in which it was asked. */
export const saidTo = ({ choices }: Pick<Question, "choices">, { chosen, words, isInWords }: EnteredSaid): Said => ({
  chosen: choices.flatMap(({ label }) => (chosen.includes(label) ? [label] : [])),
  ...(isInWords && words.trim() !== "" ? { words: words.trim() } : {}),
});

/** The next question without an answer after one, from the first on again; nothing if there is no other. */
export function nextOpen(said: ReadonlyArray<Said>, after: number): number | undefined {
  const order = said.map((_, index) => (after + 1 + index) % said.length);
  return order.find((index) => index !== after && !saysSomething(said[index] ?? { chosen: [] }));
}

/** What pressing Enter, or the button for it, does: sends all, goes on to a question that is open, or nothing yet. */
type QuestionStep = { readonly _tag: "Send" | "Wait" } | { readonly _tag: "Next"; readonly question: number };

export function questionStep({
  said,
  at,
  hasFiles,
  isReady,
}: {
  /** Of each question, in their order. */
  readonly said: ReadonlyArray<Said>;
  readonly at: number;
  /** Files are an answer too, to all of them. */
  readonly hasFiles: boolean;
  /** Whether all that goes with it has come. */
  readonly isReady: boolean;
}): QuestionStep {
  if (hasFiles || said.every(saysSomething)) {
    return { _tag: isReady ? "Send" : "Wait" };
  }
  const next = nextOpen(said, at);
  return next === undefined ? { _tag: "Wait" } : { _tag: "Next", question: next };
}
