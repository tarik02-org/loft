import {
  besideWords,
  filesOf,
  leaveOf,
  partedFor,
  putAway,
  STASH,
  Stashed,
  withFiles,
  withTaken,
} from "#/drafts/stash.ts";
import type { MessageDraft } from "#/message/drafts.ts";
import type { Telling } from "#/message/telling.ts";
import { NOTHING } from "#/message/messageDraft.ts";
import { filesAgain } from "#/queries/files.ts";
import { useCredentials } from "#/queries/lists.ts";
import { knownNow } from "#/queries/together.ts";
import type { ZoneId } from "@loft/domain/Zone";
import { removeDraft, useDrafts, useDraftStore } from "@loft/plugin/client/drafts";
import type { Draft } from "@loft/plugin/client/drafts";
import { useStart } from "@loft/plugin/client/start";
import { orTell } from "@loft/plugin/client/tell";
import * as Effect from "effect/Effect";
import { useState } from "react";

export type Entry = Draft<Stashed>;

/** What a message is written in, for the stash. */
export interface WrittenIn {
  /** What it is called: the title of the thread. */
  readonly name: string;
  /** The zone that it is in, or will be. */
  readonly zoneId: ZoneId;
}

interface StashOptions {
  readonly at: WrittenIn;
  /** What is written now; nothing while nothing is, or while it cannot be put away. */
  readonly message: MessageDraft | undefined;
  readonly change: (to: (current: MessageDraft) => MessageDraft) => unknown;
  readonly tell: Telling;
  /** Called once something was taken out into the field. */
  readonly onTaken: () => void;
}

/** Messages that were put away, and how one goes there and comes back. */
export function useStash({ at, message, change, tell, onTaken }: StashOptions) {
  const start = useStart();
  const store = useDraftStore();
  const entries = useDrafts(STASH, Stashed);
  const credentials = useCredentials();
  const [isOpen, setIsOpen] = useState(false);
  /** What was not taken along, in words. */
  const [stayed, setStayed] = useState<string>();
  const partsOf = ({ content }: Entry) =>
    partedFor(content.message, content.zoneId, at.zoneId, { ...knownNow(), credentials });

  const take = (entry: Entry, isCopy = false) => {
    const { goes, stays } = partsOf(entry);
    setIsOpen(false);
    const files = isCopy ? filesOf(goes) : [];
    start(
      // A file belongs to the project of the message that it is sent with, and this one may be sent twice.
      (files.length === 0 ? Effect.succeed([]) : filesAgain(files.map(({ id }) => id))).pipe(
        Effect.map((again) => {
          const others = new Map(files.flatMap(({ id }, index) => (again[index] ? [[id, again[index]] as const] : [])));
          change((current) => withTaken(current, withFiles(goes, others)));
          if (!isCopy) {
            leaveOf(store, entry.id, stays);
          }
          setStayed(stays === undefined ? undefined : besideWords(stays));
          onTaken();
        }),
        orTell("Couldn't copy from the stash"),
      ),
    );
  };
  const put = () => {
    if (message === undefined) {
      return;
    }
    const id = putAway(store, { message, from: at.name, zoneId: at.zoneId });
    change(() => NOTHING);
    setStayed(undefined);
    tell.done("Moved to the stash", {
      name: "Undo",
      onAct: () => {
        leaveOf(store, id, undefined);
        change((current) => withTaken(current, message));
      },
    });
  };
  return {
    entries,
    isOpen,
    setIsOpen,
    canPut: message !== undefined,
    put,
    take,
    remove: ({ id }: Entry) => {
      const takeBack = removeDraft(store, { kind: STASH, id });
      tell.done("Removed from the stash", { name: "Undo", onAct: takeBack });
    },
    /** What would not come along, in words; empty if all would. */
    staying: (entry: Entry) => besideWords(partsOf(entry).stays ?? {}),
    stayed,
    forgetStayed: () => {
      setStayed(undefined);
    },
    /** What the key does: puts away what is written, or takes back what there is. */
    toggle: () => {
      const [only, ...more] = entries;
      if (message !== undefined) {
        put();
      } else if (only !== undefined && more.length === 0) {
        take(only);
      } else if (only !== undefined) {
        setIsOpen(!isOpen);
      }
    },
  };
}
