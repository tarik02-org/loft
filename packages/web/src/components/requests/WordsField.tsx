import { linesOf } from "@loft/domain/documentOf";
import { toMarkdown } from "@loft/domain/toMarkdown";
import { AttachedLooksContext } from "@loft/ui/MentionChip";
import { cn } from "@loft/ui/utils";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { Editor } from "#/components/editor/Editor.tsx";
import type { EditorHandle } from "#/components/editor/Editor.tsx";
import type { AnswerAttachments } from "#/components/requests/useAnswerAttachments.tsx";

const documentOf = (text: string) => (text === "" ? undefined : { type: "doc", content: linesOf(text) });
const no = () => false;
const nothing = () => undefined;
const noOffers = () => [];

interface WordsFieldProps {
  readonly id: string;
  readonly label: string;
  readonly placeholder: string;
  /** Whether it has a frame of its own, and is not a line among choices. */
  readonly isAlone: boolean;
  readonly value: string;
  readonly along: AnswerAttachments;
  readonly onChange: (words: string) => void;
  /** Enter, where a line begins with Shift or on the screen's keyboard. */
  readonly onEnter: () => void;
}

/** What a person says to a question in their own words, which may speak of the files that go with it. */
export function WordsField({ id, label, placeholder, isAlone, value, along, onChange, onEnter }: WordsFieldProps) {
  const editor = useRef<EditorHandle>(null);
  const [initial] = useState(() => documentOf(value));
  const written = useRef(value);
  useEffect(() => {
    // It may be written in another window, or lose a file or a secret beside it.
    if (value !== written.current) {
      written.current = value;
      editor.current?.show(documentOf(value));
    }
  }, [value]);
  useEffect(() => {
    const field = editor.current?.element();
    if (field !== undefined) {
      field.id = id;
    }
  }, [id]);
  const { noteField, noteAlone } = along;
  const come = useEffectEvent(() => {
    const leave = isAlone && editor.current !== null ? noteAlone(editor.current) : undefined;
    return () => {
      leave?.();
      noteField(undefined);
    };
  });
  useEffect(() => come(), []);
  return (
    <div
      onFocus={() => {
        noteField(editor.current ?? undefined);
      }}
      onDrop={(event) => {
        if (event.dataTransfer.files.length > 0) {
          event.preventDefault();
          noteField(editor.current ?? undefined);
          editor.current?.insertAttached(along.add([...event.dataTransfer.files]), {
            left: event.clientX,
            top: event.clientY,
          });
        }
      }}
      className={cn(
        "max-h-64 min-w-0 overflow-y-auto wrap-anywhere [&_.message-editor]:text-[length:inherit] [&_.message-editor]:leading-5",
        isAlone &&
          "rounded-lg border border-input bg-background px-[calc(--spacing(2.5)-1px)] py-[calc(--spacing(1)-1px)] text-base shadow-xs/5 ring-ring/24 transition-shadow has-focus-visible:border-ring has-focus-visible:ring-[3px] has-focus-visible:ring-inset sm:text-sm dark:bg-input/32 [&_.message-editor]:min-h-[3lh]",
      )}
    >
      <AttachedLooksContext value={along.looks}>
        <Editor
          ref={editor}
          initial={initial}
          placeholder={placeholder}
          zoneId={along.zoneId}
          isWithoutSigns
          beside={{ label, longest: Number.POSITIVE_INFINITY, onAbove: no, onEmptied: nothing }}
          onChange={(document) => {
            written.current = document === undefined ? "" : toMarkdown(document);
            onChange(written.current);
          }}
          onSend={onEnter}
          onBelow={no}
          onFiles={(files) => along.add(files)}
          onSuggest={noOffers}
        />
      </AttachedLooksContext>
    </div>
  );
}
