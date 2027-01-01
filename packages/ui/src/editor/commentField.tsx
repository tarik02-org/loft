import { MAX_LINE_COMMENT } from "@loft/domain/LineComment";
import { createContext } from "react";
import type { ReactNode, Ref } from "react";

import { isTypedOnScreen } from "#/page/screenKeyboard.ts";

export interface CommentFieldHandle {
  readonly focus: (at?: "start" | "end") => void;
  readonly element: () => HTMLElement | undefined;
}
/** What the field for a comment has of its place among others. */
export interface CommentFieldProps {
  readonly ref: Ref<CommentFieldHandle>;
  readonly label: string;
  readonly value: string;
  readonly onChange: (comment: string) => void;
  /** Go on where the caret can go no further in it, and answer whether there is something. */
  readonly onAbove: () => boolean;
  readonly onBelow: () => boolean;
  readonly onLeave: () => void;
  /** Something is taken away where nothing is written. */
  readonly onEmptied: () => void;
}

/** The field for a comment beside the lines that it is on. */
export interface LineFieldProps extends Pick<
  CommentFieldProps,
  "label" | "value" | "onChange" | "onLeave" | "onEmptied"
> {
  /** Whether the person is to write there at once. */
  readonly isFresh: boolean;
}

const PlainField = ({ label, value, isFresh, onChange, onLeave, onEmptied }: LineFieldProps) => (
  <textarea
    autoFocus={isFresh}
    rows={1}
    maxLength={MAX_LINE_COMMENT}
    aria-label={label}
    placeholder="Comment"
    enterKeyHint="enter"
    className="field-sizing-content block max-h-60 w-full resize-none bg-transparent leading-relaxed outline-none placeholder:text-placeholder pointer-coarse:text-base"
    value={value}
    onChange={({ currentTarget }) => {
      onChange(currentTarget.value);
    }}
    onKeyDown={(event) => {
      if (event.nativeEvent.isComposing) {
        return;
      }
      if (event.key === "Escape" || (event.key === "Enter" && !event.shiftKey && !event.altKey && !isTypedOnScreen())) {
        event.preventDefault();
        onLeave();
      } else if (event.key === "Backspace" && value === "") {
        event.preventDefault();
        onEmptied();
      }
    }}
  />
);
/** Draws that field. The app knows what a sign offers, and gives one that does. */
export const LineFieldContext = createContext<(field: LineFieldProps) => ReactNode>((field) => (
  <PlainField {...field} />
));
