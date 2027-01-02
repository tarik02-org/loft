import { linesOf } from "@loft/domain/documentOf";
import { MAX_LINE_COMMENT } from "@loft/domain/LineComment";
import { toMarkdown } from "@loft/domain/toMarkdown";
import type { CommentFieldProps } from "@loft/ui/commentField";
import { useEffect, useImperativeHandle, useRef, useState } from "react";

import { Editor } from "#/components/editor/Editor.tsx";
import type { BesideText, EditorHandle, EditorProps } from "#/components/editor/Editor.tsx";

const documentOf = (text: string) => (text === "" ? undefined : { type: "doc", content: linesOf(text) });

/** What a person says of something that their message cites, with the signs that the message has. */
export function CommentField({
  ref,
  label,
  value,
  onChange,
  onAbove,
  onBelow,
  onLeave,
  onEmptied,
  over,
  ...more
}: CommentFieldProps &
  Pick<BesideText, "over"> &
  Pick<EditorProps, "zoneId" | "projectId" | "threadId" | "onSend" | "onFiles" | "onSuggest" | "ofServers">) {
  const editor = useRef<EditorHandle>(null);
  const [initial] = useState(() => documentOf(value));
  useImperativeHandle(ref, () => ({
    focus: (at) => editor.current?.focus(at),
    element: () => editor.current?.element(),
  }));
  const written = useRef(value);
  useEffect(() => {
    // It is written beside the lines too that it is on, and in other windows.
    if (value !== written.current) {
      written.current = value;
      editor.current?.show(documentOf(value));
    }
  }, [value]);
  return (
    <Editor
      {...more}
      ref={editor}
      initial={initial}
      placeholder="Comment"
      beside={{ label, longest: MAX_LINE_COMMENT, over, onAbove, onLeave, onEmptied }}
      onChange={(document) => {
        written.current = document === undefined ? "" : toMarkdown(document);
        onChange(written.current);
      }}
      onBelow={onBelow}
    />
  );
}
