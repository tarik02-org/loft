import { createContext, useContext } from "react";
import type { ReactNode } from "react";

import { cn } from "#/base/utils.ts";

interface OutlineProps {
  readonly children: ReactNode;
  /** Whether real words are in it, which are to be read: then what is not has `breathes` itself. */
  readonly hasWords?: boolean;
  readonly className?: string;
}

/** What stands in the place of outlines while nothing comes, as there is no connection: a loading that never ends says nothing. */
export const NothingComesContext = createContext<ReactNode>(undefined);

/** The outline of what was asked for and is not here yet. */
export function Outline({ children, hasWords = false, className }: OutlineProps) {
  const instead = useContext(NothingComesContext);
  return (
    instead ?? (
      <div role="status" aria-label="Loading" data-coming="" className={cn("wait", !hasWords && "breathes", className)}>
        {children}
      </div>
    )
  );
}

/** In the place of some words, about as long as they are. */
export const OutlineBar = ({ letters, className }: { readonly letters: number; readonly className?: string }) => (
  <span aria-hidden className={cn("outline-bar", className)} style={{ width: `${letters * 0.5}em` }} />
);

interface OutlineLinesProps {
  /** How far each goes, in hundredths of the room. Nothing between two paragraphs is a zero. */
  readonly lines: ReadonlyArray<number>;
  readonly className?: string;
}

/** Lines of a text. */
export const OutlineLines = ({ lines, className }: OutlineLinesProps) => (
  <span aria-hidden className={cn("grid gap-3", className)}>
    {lines.map((width, index) => (
      // oxlint-disable-next-line react/no-array-index-key -- they are never in another order
      <span key={index} className={cn(width > 0 ? "outline-bar" : "h-1")} style={{ width: `${width}%` }} />
    ))}
  </span>
);

const PART = [34, 52, 61, 28, 0, 46, 70, 58, 39, 66, 22, 0, 48, 55, 31, 63, 44, 18];
/** As many as go into the highest window. */
const CODE = [...PART, ...PART, ...PART];

const CodeLines = ({ className }: { readonly className?: string }) => (
  <span aria-hidden className={cn("grid content-start gap-3", className)}>
    {CODE.map((width, index) => (
      // oxlint-disable-next-line react/no-array-index-key -- they are never in another order
      <span key={index} className="flex gap-4">
        <span className="outline-bar w-4 shrink-0" />
        <span
          className={width > 0 ? "outline-bar" : ""}
          style={{ width: `${width}%`, marginInlineStart: `${(index % 4) * 1.25}rem` }}
        />
      </span>
    ))}
  </span>
);

/** Of code: lines that begin further in, beside their numbers, down to the end of the room there is. */
export const CodeOutline = ({ className }: { readonly className?: string }) => (
  <Outline className={cn("min-h-0 flex-1 overflow-clip px-4 py-3", className)}>
    <CodeLines />
  </Outline>
);

const BAR = (
  <>
    <OutlineBar letters={10} />
    <OutlineBar letters={12} />
  </>
);

interface ChangesOutlineProps {
  /** Whether what one can choose is over them, or under them on a phone. */
  readonly hasBar?: boolean;
}

/** Of what has changed: the bar, the name of the first file, and its lines. */
export const ChangesOutline = ({ hasBar = true }: ChangesOutlineProps) => (
  <Outline className="flex h-full min-h-0 flex-1 flex-col">
    {hasBar && (
      <div aria-hidden className="flex h-10 shrink-0 items-center gap-4 border-b border-border/60 px-4 max-md:hidden">
        {BAR}
      </div>
    )}
    <div aria-hidden className="flex h-9 shrink-0 items-center gap-2.5 px-3">
      <span className="outline-bar size-3.5" />
      <OutlineBar letters={18} />
    </div>
    <CodeLines className="min-h-0 flex-1 overflow-clip px-3 pt-1" />
    {hasBar && (
      <div aria-hidden className="hidden h-13 shrink-0 items-center gap-6 border-t border-border/60 px-4 max-md:flex">
        {BAR}
      </div>
    )}
  </Outline>
);

const ROWS = [38, 52, 30, 46, 58, 34, 49, 41];

/** Rows of a list or a tree, each with its mark, and as high as a finger wants them on a phone: `useRowHeight`. */
export const ListOutline = ({ rows = 8, className }: { readonly rows?: number; readonly className?: string }) => (
  <Outline className={cn("px-2 py-1", className)}>
    {ROWS.slice(0, rows).map((width) => (
      <span
        key={width}
        aria-hidden
        className="flex h-(--row-height) items-center max-md:h-[max(var(--row-height),2.75rem)] gap-2.5 px-1.5"
      >
        <span className="outline-bar size-3.5 shrink-0" />
        <span className="outline-bar" style={{ width: `${width}%` }} />
      </span>
    ))}
  </Outline>
);
