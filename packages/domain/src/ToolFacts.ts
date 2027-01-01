import * as Schema from "effect/Schema";

import { PluginId } from "./Plugin.ts";
import { Along } from "./Citation.ts";
import { Met } from "./Who.ts";

/** What a tool knows of its answer and says beside the text. Of one that says nothing, all of the text is shown. */
export const ToolFacts = Schema.Struct({
  /** The plugin mention that the person can open from the row of this call. */
  callLink: Schema.optionalKey(Schema.Struct({ plugin: PluginId, kind: Schema.String, id: Schema.String })),
  /** Terminal styles for the person, by UTF-16 offset in the plain answer. */
  sgr: Schema.optionalKey(Schema.Array(Schema.Tuple([Schema.Int, Schema.String]))),
  /** Of a command that ended by itself, also 0. One without it was stopped, killed or lost, which is no success. */
  exitCode: Schema.optionalKey(Schema.Int),
  /**
   * Which part of the text is the answer: the rest is said to the agent, such as that there is more to read. Counted in
   * UTF-16 units of the text as it is kept, from `start` up to and without `end`. It is empty where the tool gave
   * nothing, and the text says so in words.
   */
  answer: Schema.optionalKey(Schema.Struct({ start: Schema.Int, end: Schema.Int })),
  /**
   * Set where a person gave the answer, which then is their word, and not data: what they wrote in it themselves. The
   * words of choices are the agent's, so they are only in the text, which says that the person chose them.
   */
  byPerson: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Set where a program gave that answer in the person's place: the name of its access. It is no word of the person. */
  byAccess: Schema.optionalKey(Schema.String),
  /** Set where a rule, a level or the person has refused it, so nothing of it was done. */
  isRefused: Schema.optionalKey(Schema.Literal(true)),
  /**
   * What it did not reach, as nobody has trusted its host key: an environment by its name, or something of a plugin's
   * equipment by its ref, `ssh/web-1`.
   */
  untrusted: Schema.optionalKey(Schema.String),
  /** Whom it told of, each once, however often they are in the answer: `metOnce`. No model reads it here. */
  people: Schema.optionalKey(Schema.Array(Met)),
  /** What it handed on, for the person, and for who gets the answer that an agent finished with. No model reads it here. */
  along: Schema.optionalKey(Along),
  /** Set where Loft has deleted what it answered, as its thread is old. The text only says so. */
  isCleaned: Schema.optionalKey(Schema.Literal(true)),
});
export type ToolFacts = typeof ToolFacts.Type;

/** These alone, of something that has more. */
export const factsOf = ({
  callLink,
  sgr,
  exitCode,
  answer,
  byPerson,
  byAccess,
  isRefused,
  untrusted,
  people,
  along,
  isCleaned,
}: ToolFacts): ToolFacts => ({
  ...(callLink === undefined ? {} : { callLink }),
  ...(sgr === undefined ? {} : { sgr }),
  ...(exitCode === undefined ? {} : { exitCode }),
  ...(answer === undefined ? {} : { answer }),
  ...(byPerson === undefined ? {} : { byPerson }),
  ...(byAccess === undefined ? {} : { byAccess }),
  ...(isRefused === undefined ? {} : { isRefused }),
  ...(untrusted === undefined ? {} : { untrusted }),
  ...(people === undefined ? {} : { people }),
  ...(along === undefined ? {} : { along }),
  ...(isCleaned === undefined ? {} : { isCleaned }),
});

/** The same of a text of which only the beginning is kept, up to `length`. */
export const cutTo = ({ answer, ...rest }: ToolFacts, length: number): ToolFacts => ({
  ...rest,
  ...(answer === undefined
    ? {}
    : { answer: { start: Math.min(answer.start, length), end: Math.min(answer.end, length) } }),
});

/** What of the text a person is shown. Of a text that is not all here yet, as far as it is. */
export const answerIn = (text: string, { answer }: ToolFacts): string =>
  answer === undefined ? text : text.slice(answer.start, answer.end);
