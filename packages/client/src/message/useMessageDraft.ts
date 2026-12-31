import { useDraft, usePlaceStore } from "@loft/plugin/client/view";
import * as Equal from "effect/Equal";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef } from "react";
import type { RefObject } from "react";

import type { Mention } from "@loft/domain/Mention";

import type { PickedFile } from "#/connection/place.ts";

import { attachedIn } from "#/message/attached.ts";
import { noteSeen } from "#/message/comingAlong.ts";
import { MessageDraft } from "#/message/drafts.ts";
import { followingIn } from "#/message/following.ts";
import type { Release } from "#/message/following.ts";
import { NOTHING, changeMessage, filesShown, messageNow, withoutComing, withoutFile } from "#/message/messageDraft.ts";
import { uploadsHere, useUploads } from "#/message/uploads.ts";
import type { Upload } from "#/message/uploads.ts";

/** Shows a text that has come from elsewhere, or none. */
export interface TextField {
  readonly show: (document: NonNullable<MessageDraft["document"]> | undefined) => void;
  /** Takes the mentions of something out of the text, as the person could, so that they can undo it. */
  readonly leaveOut: (names: ReadonlyArray<string>) => void;
}

interface MessageDraftOptions {
  /** What the message is kept by until it is sent. */
  readonly name: string;
  /** What is there until somebody writes something else. */
  readonly begins: MessageDraft | undefined;
  /** The field that shows its text. */
  readonly editor: RefObject<TextField | null>;
  readonly release: Release;
}

/** A message that is being written, with its files: kept over a reload, and followed where another page changes it. */
export function useMessageDraft({ name, begins, editor, release }: MessageDraftOptions) {
  const store = usePlaceStore();
  const place = useMemo(() => ({ store, name }), [store, name]);
  const [draft] = useDraft(name, MessageDraft);
  const uploads = useUploads(place);
  const change = useCallback((to: (current: MessageDraft) => MessageDraft) => changeMessage(place, to), [place]);
  const add = useCallback(
    (files: Iterable<PickedFile>, of?: string): ReadonlyArray<Mention> => {
      const spokenOf = new Set(attachedIn(messageNow(place)).map(({ id }) => id));
      return uploadsHere
        .add(place, files, of)
        .filter(({ id, state }) => state._tag === "Uploading" && !spokenOf.has(id))
        .map(({ id, name: label }) => ({ kind: "attachment", id, label }));
    },
    [place],
  );
  useEffect(() => {
    noteSeen(draft ?? NOTHING);
  }, [draft]);
  const { edit, spokenOf, takeOut, releaseBy } = useMemo(() => followingIn(place), [place]);
  useLayoutEffect(() => {
    releaseBy(release);
  });
  /** Takes something away with all that speaks of it; answers whether there was such a thing. */
  const takeAway = (key: string): boolean => {
    const names = takeOut(key);
    editor.current?.leaveOut(names);
    return names.length > 0;
  };

  const refuse = useCallback(
    (what: string, why: string) => {
      uploadsHere.refuse(place, what, why);
    },
    [place],
  );

  /** What the field has: that is never put into it again, as the caret would be lost. */
  const inField = useRef(draft?.document ?? null);
  useLayoutEffect(() => {
    const document = draft?.document ?? null;
    if (!Equal.equals(document, inField.current)) {
      inField.current = document;
      editor.current?.show(document ?? undefined);
    }
  }, [draft, editor]);
  const begin = useEffectEvent(() => {
    if (draft === undefined && begins !== undefined) {
      change(() => begins);
    }
  });
  useEffect(() => {
    begin();
  }, []);

  return {
    /** Nothing while nothing is written. */
    draft,
    files: filesShown(draft ?? NOTHING, uploads),
    change,
    /** What the field says of itself. */
    write: (document: MessageDraft["document"]) => {
      inField.current = document;
      edit((current) => ({ ...current, document }));
    },
    edit,
    spokenOf,
    add,
    refuse,
    removeFile: ({ id, of, state }: Upload) => {
      if (of === null && takeAway(id)) {
        return;
      }
      uploadsHere.drop(place, (upload) => upload.id === id);
      change((current) =>
        state._tag === "Done"
          ? withoutFile(current, state.attachment.id)
          : withoutComing(current, (file) => file.id === id),
      );
    },
    removeCapture: takeAway,
    /** Once a message is sent, nobody asks any more how its files came. */
    forgetUploads: () => {
      uploadsHere.drop(place, ({ state }) => state._tag === "Done");
    },
    /** Lets go of all of it, also of files that are still to come. */
    discard: () => {
      uploadsHere.drop(place);
      change(() => NOTHING);
    },
  };
}
