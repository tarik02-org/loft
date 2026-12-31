import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const Told = Schema.Struct({ message: Schema.NonEmptyString });
const decodeTold = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Union([Schema.Struct({ error: Told }), Told])),
);

/** What a service says in words, where it says it in JSON, as `400: {"message":"No such model"}`. */
export const inWords = (reason: string): string =>
  Option.match(decodeTold(reason.slice(Math.max(0, reason.indexOf("{")))), {
    onNone: () => reason,
    onSome: (told) => ("error" in told ? told.error.message : told.message),
  });

/** An account without credit, or with a plan that is used up, whatever the status: some call it a wrong request. */
const NOTHING_LEFT = /\bout of (?:extra )?usage\b|credit balance is too low|insufficient_quota/i;
export const hasNothingLeft = (said: string): boolean => NOTHING_LEFT.test(said);
export const nothingLeft = (said: string): string =>
  `The account behind this provider has no usage left for this kind of request: ${inWords(said)}`;
