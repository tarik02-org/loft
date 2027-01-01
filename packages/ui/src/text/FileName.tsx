import type { ToolFacts } from "@loft/domain/ToolFacts";
import * as Equal from "effect/Equal";
import { createContext, useContext, useMemo, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";

import { fileNamed, piecesOf } from "@loft/utils/fileNames";
import type { NamedFile } from "@loft/utils/fileNames";
import { coloredPieces } from "#/text/ansi.tsx";
import { OPENS } from "#/text/opens.ts";
import { TextPlaceContext } from "#/text/textPlace.ts";
import { Tip } from "#/base/Tip.tsx";
import { cn } from "#/base/utils.ts";

/** Files that texts name, as whoever has them knows them. */
export interface FileNames {
  /** Whether there is such a file now. It may have to be asked for far away. */
  readonly has: (file: NamedFile) => Promise<boolean>;
  readonly open: (file: NamedFile) => void;
}
/** None where nobody can open a file. */
export const FileNamesContext = createContext<FileNames | undefined>(undefined);

interface FileNameProps {
  readonly file: NamedFile;
  /** Whether it was only guessed that this is a file: then nothing shows it before it is known. */
  readonly isGuess?: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}

/** Whether somebody selects words, and does not press them. */
const isSelecting = () => window.getSelection()?.isCollapsed === false;

/**
 * The name of a file in a text, which opens it. It is asked for once somebody points at it: a conversation has hundreds
 * of names, and what has them may be far away.
 */
export function FileName({ file, isGuess = false, className, children }: FileNameProps) {
  const files = useContext(FileNamesContext);
  const [looked, setLooked] = useState<{ readonly for: NamedFile; readonly isThere: boolean }>();
  // The text may name another file by now.
  const isThere = looked !== undefined && Equal.equals(looked.for, file) ? looked.isThere : undefined;
  if (files === undefined) {
    return <span className={className}>{children}</span>;
  }
  const look = () => {
    void files.has(file).then((isHere) => setLooked({ for: file, isThere: isHere }));
  };
  const open = () => {
    if (isThere !== false) {
      files.open(file);
    }
  };
  const isLink = isThere === true || (!isGuess && isThere === undefined);
  return (
    <Tip says={!isGuess && isThere === false ? "This file no longer exists" : undefined}>
      <span
        role="presentation"
        {...(isLink ? { role: "link", ...OPENS } : {})}
        // What is only guessed would make many stops for the keys.
        tabIndex={isGuess ? undefined : 0}
        className={cn(
          isLink && "cursor-pointer rounded-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
          isLink && (isGuess ? "hover:underline" : "text-link hover:underline"),
          "underline-offset-2",
          className,
        )}
        onPointerEnter={look}
        onFocus={look}
        onClick={(event) => {
          if (!isSelecting()) {
            // It may be in a row that unfolds.
            event.stopPropagation();
            open();
          }
        }}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key === "Enter" && isLink) {
            event.stopPropagation();
            open();
          }
        }}
      >
        {children}
      </span>
    </Tip>
  );
}

/** A text that is a file's name as a whole, or any other. */
export function NamedInText({ text }: { readonly text: string }) {
  const place = useContext(TextPlaceContext);
  const file = useMemo(() => fileNamed(text), [text]);
  return file === undefined ? (
    text
  ) : (
    <FileName isGuess file={{ ...file, ...place?.from }}>
      {text}
    </FileName>
  );
}

/** What is longer is shown as it is: it is mostly data. */
const LONGEST = 200_000;

/** What a program has printed, in which files are named. `at` and `from` say where it ran. */
export function PrintedText({
  text,
  at,
  from,
  sgr,
}: { readonly text: string; readonly sgr?: ToolFacts["sgr"] } & Pick<NamedFile, "at" | "from">) {
  const pieces = useMemo(() => (text.length > LONGEST ? undefined : piecesOf(text)), [text]);
  const draw = sgr === undefined ? (words: string) => words : coloredPieces(sgr);
  return (
    pieces?.map(({ start, text: words, file }) =>
      file === undefined ? (
        draw(words, start)
      ) : (
        <FileName
          key={start}
          isGuess
          file={{ ...file, ...(at === undefined ? {} : { at }), ...(from === undefined ? {} : { from }) }}
        >
          {draw(words, start)}
        </FileName>
      ),
    ) ?? draw(text, 0)
  );
}
