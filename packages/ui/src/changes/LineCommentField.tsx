import { commentedLabel, linesLabel } from "@loft/domain/LineComment";
import type { Commented, DiffLine } from "@loft/domain/LineComment";
import { CheckIcon, XIcon } from "lucide-react";
import { useContext } from "react";
import type { ReactNode } from "react";

import { Button } from "#/base/button.tsx";
import type { FileLines } from "@loft/domain/commentedLines";
import { cn } from "#/base/utils.ts";
import { LineFieldContext } from "#/editor/commentField.tsx";

/** Below a text one only wants to know again which lines they were. */
const FEW = 3;

const LOOKS = {
  added: { sign: "+", className: "text-success-foreground" },
  removed: { sign: "-", className: "text-destructive-foreground" },
  same: { sign: " ", className: "" },
} as const;
const lookOf = (line: DiffLine) => LOOKS[line.old === null ? "added" : line.new === null ? "removed" : "same"];

/** A few lines of a diff, as it had them. */
export function FewLines({ lines, count }: Pick<FileLines, "lines" | "count">) {
  const few = lines.slice(0, FEW);
  return (
    <span dir="ltr" className="block font-mono text-xs leading-relaxed">
      {few.map((line) => {
        const { sign, className } = lookOf(line);
        return (
          <span key={`${line.old} ${line.new}`} className={cn("block truncate whitespace-pre", className)}>
            {sign} {line.text}
          </span>
        );
      })}
      {count > few.length && few.length > 0 && <span className="block">…</span>}
    </span>
  );
}

interface LineCommentFieldProps {
  readonly commented: Commented;
  readonly comment: string;
  /** The lines are not in the diff any more. */
  readonly isChanged: boolean;
  readonly isFresh: boolean;
  readonly onChange: (comment: string) => void;
  /** The person goes on elsewhere; with `isByKey` they stay in the changes. */
  readonly onLeave: (isByKey: boolean) => void;
  readonly onRemove: () => void;
  /** Below it, what becomes of it. */
  readonly children?: ReactNode;
}

/** What a person says of lines in changes, right under them, or of a file, under its heading. */
export function LineCommentField({
  commented,
  comment,
  isChanged,
  isFresh,
  onChange,
  onLeave,
  onRemove,
  children,
}: LineCommentFieldProps) {
  const label = commentedLabel(commented);
  const renderField = useContext(LineFieldContext);
  return (
    <div
      role="presentation"
      // The code is as wide as it is without it.
      className="group/comment relative contain-inline-size border-y border-border/60 bg-background py-2 ps-3 pe-10 font-sans text-sm text-foreground pointer-coarse:pe-24"
      // The view would select lines, or go on to another one.
      onPointerDown={(event) => {
        event.stopPropagation();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
      }}
    >
      {commented._tag === "Lines" && (isChanged || commented.count > 1) && (
        <p className="mb-1 text-xs text-muted-foreground tabular-nums">
          {linesLabel(commented)}
          {isChanged && " · Changed since"}
        </p>
      )}
      {commented._tag === "Lines" && isChanged && (
        <div className="mb-1 border-s-2 border-foreground/20 ps-3 text-muted-foreground">
          <FewLines {...commented} />
        </div>
      )}
      <div
        onBlur={({ currentTarget, relatedTarget }) => {
          if (!(relatedTarget instanceof Node && currentTarget.contains(relatedTarget))) {
            onLeave(false);
          }
        }}
      >
        {renderField({
          label: `Comment on ${label}`,
          value: comment,
          isFresh,
          onChange,
          onLeave: () => {
            onLeave(true);
          },
          onEmptied: onRemove,
        })}
      </div>
      {children}
      {/* Enter begins a line on the screen's keyboard, and does not leave the field. */}
      <Button
        size="icon-xs"
        variant="ghost-muted"
        className="invisible absolute end-13 top-1.5 hidden group-focus-within/comment:visible pointer-coarse:inline-flex"
        aria-label={`Done with the comment on ${label}`}
        title="Done"
        onMouseDown={(event) => {
          event.preventDefault();
        }}
        onClick={() => {
          onLeave(true);
        }}
      >
        <CheckIcon />
      </Button>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        className="absolute end-2 top-1.5"
        aria-label={`Remove the comment on ${label}`}
        title="Remove"
        onMouseDown={(event) => {
          event.preventDefault();
        }}
        onClick={onRemove}
      >
        <XIcon />
      </Button>
    </div>
  );
}
