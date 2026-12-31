import { isAttached, mentionsIn, replaceMentions } from "@loft/domain/Mention";
import type { Mention } from "@loft/domain/Mention";
import { MENTION, mentionContent, mentionIn } from "@loft/domain/writtenNode";
import type { ReadNode } from "@loft/domain/writtenNode";
import { isList, isObject } from "@loft/domain/itemParts";
import type * as Schema from "effect/Schema";

import type { ComingFile, DraftCapture, DraftFile, MessageDraft } from "#/message/drafts.ts";

// Where the text of a message speaks of what is with it: a file or a capture and its mentions belong together.

/** What a draft has with it, and at which place among others of its kind. */
export type Thing =
  | { readonly _tag: "File"; readonly at: number; readonly file: DraftFile }
  | { readonly _tag: "Coming"; readonly at: number; readonly file: ComingFile }
  | {
      readonly _tag: "Capture";
      readonly at: number;
      readonly capture: DraftCapture;
      readonly coming: ReadonlyArray<ComingFile>;
    };

/** By which the text speaks of a file while it is written. That is there before the server has given it an ID. */
export const keyOfFile = ({ key, id }: DraftFile): string => key ?? id;
export const keyOfThing = (thing: Thing): string =>
  thing._tag === "Capture" ? thing.capture.id : thing._tag === "File" ? keyOfFile(thing.file) : thing.file.id;
/** Text that was copied elsewhere may have the ID. */
export const namesOf = (thing: Thing): ReadonlyArray<string> =>
  thing._tag === "File" ? [keyOfFile(thing.file), thing.file.id] : [keyOfThing(thing)];

export const thingsIn = ({ files, coming = [], captures = [] }: MessageDraft): ReadonlyArray<Thing> => [
  ...files.map((file, at) => ({ _tag: "File" as const, at, file })),
  ...coming.flatMap((file, at) => (file.of === null ? [{ _tag: "Coming" as const, at, file }] : [])),
  ...captures.map((capture, at) => ({
    _tag: "Capture" as const,
    at,
    capture,
    coming: coming.filter(({ of }) => of === capture.id),
  })),
];
export const thingNamed = (draft: MessageDraft, name: string): Thing | undefined =>
  thingsIn(draft).find((thing) => namesOf(thing).includes(name));

export function withoutThing(draft: MessageDraft, thing: Thing): MessageDraft {
  const key = keyOfThing(thing);
  const { files, coming = [], captures = [], ...rest } = draft;
  const [comingLeft, capturesLeft] = [
    coming.filter(({ id, of }) => id !== key && of !== key),
    captures.filter(({ id }) => id !== key),
  ];
  return {
    ...rest,
    files: files.filter((file) => keyOfFile(file) !== key),
    ...(comingLeft.length === 0 ? {} : { coming: comingLeft }),
    ...(capturesLeft.length === 0 ? {} : { captures: capturesLeft }),
  };
}

export function withThing(draft: MessageDraft, thing: Thing): MessageDraft {
  const { files, coming = [], captures = [] } = draft;
  switch (thing._tag) {
    case "File":
      return { ...draft, files: files.toSpliced(thing.at, 0, thing.file) };
    case "Coming":
      return { ...draft, coming: coming.toSpliced(thing.at, 0, thing.file) };
    case "Capture":
      return {
        ...draft,
        captures: captures.toSpliced(thing.at, 0, thing.capture),
        ...(thing.coming.length === 0 ? {} : { coming: [...coming, ...thing.coming] }),
      };
  }
}

const inNode = ({ type, attrs = {}, content = [] }: ReadNode): ReadonlyArray<Mention> =>
  type === MENTION ? [mentionIn(attrs) ?? []].flat().filter(isAttached) : content.flatMap(inNode);
const comments = ({ citations = [], lineComments = [] }: MessageDraft) =>
  [...citations, ...lineComments].map(({ comment }) => comment);

/** The mentions of what is with the message, also in what it says of what it cites. */
export const attachedIn = (draft: MessageDraft): ReadonlyArray<Mention> => [
  ...inNode(draft.document ?? {}),
  ...comments(draft).flatMap((comment) => mentionsIn(comment).filter(isAttached)),
];

/** A text without the mentions of something. */
export const withoutNamed = (text: string, names: ReadonlyArray<string>): string =>
  replaceMentions(text, (mention, link) => (isAttached(mention) && names.includes(mention.id) ? "" : link));

/** Has a document speak of files and captures by other names, or not at all where there is none. */
export const renamedIn = (
  document: MessageDraft["document"],
  nameOf: (id: string) => string | undefined,
): MessageDraft["document"] => (document === null ? null : renamed(document, nameOf));
function renamed(node: Schema.JsonObject, nameOf: (id: string) => string | undefined): Schema.JsonObject {
  const { content } = node;
  return content === undefined || !isList(content)
    ? node
    : {
        // oxlint-disable-next-line typescript/no-misused-spread -- it is JSON, and of no class
        ...node,
        content: content.flatMap((one): ReadonlyArray<Schema.Json> => {
          const [mention] = isObject(one) && one["type"] === MENTION ? inNode(one) : [];
          if (mention === undefined) {
            return [isObject(one) ? renamed(one, nameOf) : one];
          }
          const id = nameOf(mention.id);
          return id === undefined ? [] : [mentionContent({ ...mention, id })];
        }),
      };
}

export interface Followed {
  readonly draft: MessageDraft;
  /** What the text spoke of, and does not any more. */
  readonly gone: ReadonlyArray<Thing>;
  readonly back: ReadonlyArray<Thing>;
  /** What the text speaks of now, and is not with the message. */
  readonly missing: ReadonlyArray<Mention>;
}

/** What a text spoke of before a person changed it, and what it speaks of now. */
export interface SpokenOf {
  readonly before: ReadonlyArray<Mention>;
  readonly now: ReadonlyArray<Mention>;
}

/**
 * A draft whose text a person has changed: what is with it goes with the last mention of it, and is there again with one
 * that comes back. What was never spoken of stays as it is. `known` has what went so before.
 */
export function followed(after: MessageDraft, { before, now }: SpokenOf, known: ReadonlyMap<string, Thing>): Followed {
  const had = new Set(before.map(({ id }) => id));
  const has = new Set(now.map(({ id }) => id));
  const gone = thingsIn(after).filter((thing) => {
    const names = namesOf(thing);
    return names.some((name) => had.has(name)) && !names.some((name) => has.has(name));
  });
  let draft = gone.reduce(withoutThing, after);
  const back: Array<Thing> = [];
  const missing = new Map<string, Mention>();
  for (const mention of now) {
    if (!had.has(mention.id) && thingNamed(draft, mention.id) === undefined) {
      const thing = known.get(mention.id);
      if (thing === undefined) {
        missing.set(mention.id, mention);
      } else {
        draft = withThing(draft, thing);
        back.push(thing);
      }
    }
  }
  return { draft, gone, back, missing: [...missing.values()] };
}
