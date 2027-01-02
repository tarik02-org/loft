import { commentedWith } from "@loft/domain/LineComment";
import type { ChangesOf, Commented } from "@loft/domain/LineComment";
import { mentionHref, mentionsIn } from "@loft/domain/Mention";
import type { Loaded } from "@loft/domain/changes";
import { linesIn } from "@loft/domain/commentedLines";
import type { FileLines, PlaceInFile } from "@loft/domain/commentedLines";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { useEffect, useEffectEvent, useState } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand";

import { changeDraft, useDraft, usePlaceStore } from "./view.tsx";
import type { Wanted } from "./wanted.ts";

/** A comment on lines, or on a file, in a message that is still written. */
export type DraftLineComment = Commented & { readonly key: string; readonly comment: string };

/** Those of all messages that are written now, wherever they are changed. */
export interface LineComments {
  readonly store: StoreApi<ReadonlyArray<DraftLineComment>>;
  /**
   * Puts them into the message. If somebody `goes` there with them, they are led to it, and to that of a new thread where
   * there is none. Answers whether there is one.
   */
  readonly add: (comments: ReadonlyArray<DraftLineComment>, options: { readonly goes: boolean }) => boolean;
  readonly change: (key: string, change: FileLines | Pick<DraftLineComment, "comment">) => void;
  readonly remove: (key: string) => void;
}

export { linesIn };

/** The name of the lines that somebody wants to see. They say themselves of which changes they are, and are only one. */
export const LINES = "lines";
export type WantedLines = Wanted<typeof LINES, Commented>;

/** Those that are in no message, and stay where they were written until somebody says what becomes of them. */
const Notes = Schema.Array(commentedWith({ key: Schema.String, comment: Schema.String }));
const NO_NOTES: typeof Notes.Type = [];

/** What a plugin shows may have got another title since. */
const hrefOf = (mention: string) => mentionsIn(mention).map(mentionHref)[0];
const notesOf = (of: ChangesOf): string =>
  `lines ${of._tag === "Repository" ? of.id : (hrefOf(of.mention) ?? of.mention)}`;
const isOf = (one: ChangesOf, other: ChangesOf): boolean =>
  one._tag === "Repository"
    ? other._tag === "Repository" && one.id === other.id
    : other._tag === "Mentioned" && hrefOf(one.mention) === hrefOf(other.mention);
/** Counted from the same commit too, so that all numbers are the same. */
export const areSameChanges = (one: ChangesOf, other: ChangesOf): boolean =>
  isOf(one, other) && (one._tag !== "Repository" || other._tag !== "Repository" || one.since === other.since);

interface LineNotesOptions {
  readonly of: ChangesOf;
  readonly loaded: ReadonlyMap<string, Loaded>;
  readonly lineComments: LineComments;
  /** Changes of spaces are left out, so that lines may be missing which have not changed. */
  readonly isWithoutSpaces: boolean;
  /** The message is on another page, and nobody would see what is in it. */
  readonly staysHere: boolean;
}

/** What somebody writes at lines of changes: into the message that they write, or beside it until they say more. */
export function useLineNotes({ of, loaded, lineComments, isWithoutSpaces, staysHere }: LineNotesOptions) {
  const drafts = useStore(lineComments.store);
  const store = usePlaceStore();
  const notesName = notesOf(of);
  const [notes = NO_NOTES] = useDraft(notesName, Notes);
  const changeNotes = (to: (notes: typeof Notes.Type) => typeof Notes.Type) => {
    changeDraft(store, notesName, Notes, (now = NO_NOTES) => {
      const next = to(now);
      return next.length === 0 ? undefined : next;
    });
  };
  /** One that nobody has said anything in yet: it is in no message. */
  const [opened, setOpened] = useState<DraftLineComment>();
  const [fresh, setFresh] = useState<string>();
  const isHere = (one: DraftLineComment) => {
    const file = loaded.get(one.path);
    // Among those since another commit it is only where its lines are.
    const isIn = file !== undefined && (one._tag !== "Lines" || linesIn(file, one) !== undefined);
    return areSameChanges(one.of, of) || (isOf(one.of, of) && isIn);
  };
  const kept = drafts.filter(isHere);
  const noted = notes.filter(isHere);
  const begun = [...kept, ...noted];
  const all = opened === undefined || begun.some(({ key }) => key === opened.key) ? begun : [...begun, opened];

  // The numbers go with the lines, so that the agent is told where they are now.
  const follow = useEffectEvent((comments: typeof drafts, files: typeof loaded) => {
    for (const one of comments) {
      if (one._tag !== "Lines") {
        continue;
      }
      const { _tag, key, path, of: known, first, last, lines, count, above, below } = one;
      const file = files.get(path);
      const now =
        file === undefined || !areSameChanges(known, of) ? undefined : linesIn(file, { first, last, lines, count });
      if (
        now !== undefined &&
        !isWithoutSpaces &&
        !Equal.equals(now, { _tag, first, last, lines, count, above, below })
      ) {
        lineComments.change(key, now);
        changeNotes((written) => written.map((note) => (note.key === key ? { ...note, ...now } : note)));
      }
    }
  });
  useEffect(() => {
    follow([...drafts, ...notes], loaded);
  }, [drafts, notes, loaded]);

  const close = (key: string) => {
    setOpened((current) => (current?.key === key ? undefined : current));
  };
  const remove = (key: string) => {
    close(key);
    lineComments.remove(key);
    changeNotes((written) => written.filter((one) => one.key !== key));
  };
  /** All of them, as whoever goes there is here no more. */
  const written = noted.filter(({ comment }) => comment.trim() !== "");
  return {
    all,
    /** Those with something in them that are in no message. */
    written,
    /** The one that was opened last, and that nobody has left yet. */
    fresh,
    open: (key: string, path: string, place: PlaceInFile) => {
      setFresh(key);
      setOpened({ key, of, path, ...place, comment: "" });
    },
    change: (one: DraftLineComment, comment: string) => {
      // Of letters that come faster than this is drawn, the first has put it there already.
      if (lineComments.store.getState().some(({ key }) => key === one.key)) {
        lineComments.change(one.key, { comment });
        return;
      }
      const next = { ...one, comment };
      const isNoted = noted.some(({ key }) => key === one.key);
      if (comment.trim() === "" && !isNoted) {
        setOpened(next);
        return;
      }
      if (isNoted) {
        changeNotes((those) => those.map((other) => (other.key === one.key ? { ...other, comment } : other)));
      } else if (staysHere || !lineComments.add([next], { goes: false })) {
        changeNotes((those) => [...those.filter(({ key }) => key !== one.key), next]);
      }
      close(one.key);
    },
    /** Lets go of one, which goes away if nobody has said anything in it. */
    leave: (one: DraftLineComment) => {
      setFresh((current) => (current === one.key ? undefined : current));
      if (one.comment.trim() === "") {
        remove(one.key);
      }
    },
    remove,
    giveToAgent: () => {
      lineComments.add(written, { goes: true });
      changeNotes((those) => those.filter(({ key }) => !noted.some((one) => one.key === key)));
    },
  };
}
