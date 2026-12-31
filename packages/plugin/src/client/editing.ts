import { EditedText, FileMovedOn, markOfText } from "@loft/domain/FilePlace";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { useContext, useEffect, useEffectEvent, useState } from "react";

import { LeavingContext } from "../host/clientContexts.ts";
import { SHOWN_HERE } from "./change.ts";
import type { useSteadyMutation } from "./change.ts";
import { useFork } from "./effects.ts";
import { changeDraft, useDraft, usePlaceStore } from "./view.tsx";

/** What is typed is kept once somebody pauses for so long. */
const KEPT_AFTER = "200 millis";
const markOrNone = (text: string | null | undefined) => (typeof text === "string" ? markOfText(text) : null);
const isMovedOn = Schema.is(FileMovedOn);

/** What a draft is once `saved` is in the file. */
const onward = (draft: EditedText | undefined, saved: string): EditedText | undefined =>
  draft === undefined ? undefined : { before: markOfText(saved), text: draft.text };

export type Saving = Pick<
  ReturnType<typeof useSteadyMutation<unknown, EditedText, unknown>>,
  "mutate" | "reset" | "error" | "isPending" | "variables"
>;

/**
 * What a person makes of the text of a file. It is a draft of this name until it is saved, so it outlives the tab and a
 * reload. `now` is the text that the file has now: `null` where it is gone, and nothing as long as nobody knows. A `saving`
 * that fails has it read again: there may be another one by now, which is why.
 */
export function useEditing(name: string, now: string | null | undefined, saving: Saving) {
  /** What was there last, while it is read again. */
  const [there, setThere] = useState(now);
  if (now !== undefined && now !== there) {
    setThere(now);
  }
  const store = usePlaceStore();
  const [draft, keep] = useDraft(name, EditedText);
  const { error, reset } = saving;
  /** Typed just now, and not kept yet. */
  const [typed, setTyped] = useState<EditedText>();
  const mine = typed ?? draft;
  const text = mine?.text ?? there ?? undefined;
  const [isComparing, setIsComparing] = useState(false);

  const flush = useEffectEvent(() => {
    if (typed !== undefined) {
      keep(markOfText(typed.text) === typed.before ? undefined : typed);
      setTyped(undefined);
    }
  });
  useFork(() => (typed === undefined ? undefined : Effect.delay(Effect.sync(flush), KEPT_AFTER)), [typed]);
  const onLeaving = useContext(LeavingContext);
  useEffect(
    () =>
      onLeaving(() => {
        flush();
      }),
    [onLeaving],
  );
  useEffect(
    () => () => {
      flush();
    },
    [],
  );
  // Also where somebody else has saved the same, such as this person in another window.
  const isSaved = draft !== undefined && draft.text === there;
  useEffect(() => {
    if (isSaved) {
      changeDraft(store, name, EditedText, () => undefined);
    }
  }, [isSaved, store, name]);

  const write = (edited: EditedText) => {
    keep(edited);
    setTyped(undefined);
    saving.mutate(edited, {
      failed: SHOWN_HERE,
      onSuccess: () => {
        // One may have typed on meanwhile. If not, it is let go of once the file is seen with it.
        changeDraft(store, name, EditedText, (latest) => onward(latest, edited.text));
        setTyped((latest) => onward(latest, edited.text));
        setIsComparing(false);
      },
    });
  };
  const isMine = mine !== undefined && mine.text !== there;
  const { variables: sent } = saving;
  /** Whether the file is seen as it was before this person saved it, or as it is since. */
  const isOwn = sent !== undefined && error === null && (there === sent.text || markOrNone(there) === sent.before);
  /** Whether somebody else has changed the file since. One that is gone can only be written anew. */
  const isBehind = isMine && !isOwn && typeof there === "string" && mine.before !== markOfText(there);
  const isRefused = isMovedOn(error);
  return {
    text,
    /** What is in the file; `null` where it is gone. */
    there,
    isChanged: isMine,
    isBehind,
    isSaving: saving.isPending,
    /** Why it was not saved, but for that. */
    error: isRefused && isBehind ? null : error,
    /** Whether the person is to say which one it is to be. */
    isComparing: (isComparing || isRefused) && isBehind,
    decideLater: () => {
      setIsComparing(false);
      reset();
    },
    change: (next: string) => {
      setTyped({ before: mine === undefined ? markOrNone(there) : mine.before, text: next });
      if (error !== null) {
        reset();
      }
    },
    save: () => {
      if (isBehind) {
        setIsComparing(true);
      } else if (isMine) {
        write(there === null ? { before: null, text: mine.text } : mine);
      }
    },
    /** Over what is there by now, which the person has seen. */
    saveOver: () => {
      if (isMine) {
        write({ before: markOrNone(there), text: mine.text });
      }
    },
    discard: () => {
      setTyped(undefined);
      keep(undefined);
      reset();
      setIsComparing(false);
    },
  };
}

export type Editing = ReturnType<typeof useEditing>;
