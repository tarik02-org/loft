import { takeApart } from "@loft/domain/messageTags";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// The stand-in for a model reads a message as a model does: from its text, and only what it says something about.

const Named = Schema.Struct({ name: Schema.String });
const decodeFiles = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Named)));
const decodeCapture = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ title: Schema.String })));
const decodeWoken = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      _tag: Schema.String,
      about: Schema.optionalKey(Schema.String),
      server: Schema.optionalKey(Schema.String),
      event: Schema.optionalKey(Schema.String),
      kind: Schema.optionalKey(Schema.String),
      call: Schema.optionalKey(Schema.String),
      notes: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
  ),
);

/** Messages that nobody wrote: they are nothing but this, and the model answers it. */
const UNWRITTEN: ReadonlySet<string> = new Set([
  "note",
  "outcome",
  "project",
  "record",
  "restart",
  "subagent",
  "thread",
]);

interface Read {
  readonly text: string;
  /** The names of its files. */
  readonly files: ReadonlyArray<string>;
  /** The titles of what was captured. */
  readonly captures: ReadonlyArray<string>;
  /** Where it was written, and is to be answered. */
  readonly place: string | undefined;
  /** What happened meanwhile. Without a text it is what woke the agent. */
  readonly woken: ReadonlyArray<string>;
  /** What it wanted to do then. */
  readonly notes: ReadonlyArray<string>;
}

export function readMessage(all: string): Read {
  const { words, blocks } = takeApart(all);
  const linesOf = (wanted: string) => blocks.flatMap(({ tag, inside }) => (tag === wanted ? inside.split("\n") : []));
  const happened = linesOf("events").flatMap((line) => Option.toArray(decodeWoken(line)));
  return {
    text: words === "" ? (blocks.find(({ tag }) => UNWRITTEN.has(tag))?.whole ?? "") : words,
    place: blocks.map(({ attributes }) => attributes.get("place")).find((one) => one !== undefined),
    files: linesOf("attachments")
      .flatMap((line) => Option.getOrElse(decodeFiles(line), () => []))
      .map(({ name }) => name),
    captures: linesOf("captures")
      .flatMap((line) => Option.toArray(decodeCapture(line)))
      .map(({ title }) => title),
    notes: happened.flatMap(({ notes = [] }) => notes),
    woken: happened.map(({ _tag, about, server, event, kind, call }) =>
      about === undefined ? `${_tag} of ${kind ?? call ?? `${server}/${event}`}` : `${_tag} about ${about}`,
    ),
  };
}
