import * as PosixPath from "@loft/utils/PosixPath";
import { usePinch } from "@use-gesture/react";
import { useRef } from "react";
import type { Ref } from "react";

import { cn } from "#/base/utils.ts";
import type { Kept } from "#/page/kept.ts";
import { wholePicture } from "#/page/pictures.ts";
import type { Anchor } from "#/scroll/anchor.ts";
import { AnchoredScroll } from "#/scroll/AnchoredScroll.tsx";
import type { AnchoredScrollHandle } from "#/scroll/AnchoredScroll.tsx";
import { CodeLines } from "#/text/Highlighted.tsx";

export type FileContent =
  | { readonly _tag: "Coming" }
  | { readonly _tag: "Picture"; readonly url: string }
  /** As it is in the file, and with signs for the characters that nobody sees. */
  | { readonly _tag: "Text"; readonly text: string; readonly code: string }
  | { readonly _tag: "Said"; readonly words: string };

export interface FileViewProps {
  readonly path: string;
  readonly content: FileContent;
  /** Where its text is scrolled to. */
  readonly kept: Kept<Anchor | undefined>;
  readonly wrap?: boolean;
  /** The line that somebody was led to. */
  readonly marked?: number | undefined;
  readonly handle?: Ref<AnchoredScrollHandle>;
}

/** A picture that two fingers make larger, as the page itself does not zoom. */
export function Picture({ url, name }: { readonly url: string; readonly name: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLImageElement>(null);
  /** How wide it is where all of it is in sight, in pixels. */
  const fitting = useRef(0);
  usePinch(
    ({ event, first, memo, offset: [times], origin: [x, y] }) => {
      if (frame.current === null || picture.current === null) {
        return undefined;
      }
      if (event.cancelable) {
        // Or it would scroll meanwhile.
        event.preventDefault();
      }
      const { style } = picture.current;
      const before = picture.current.getBoundingClientRect();
      /** What of it is between the fingers, which stays there. */
      const held: readonly [number, number] = memo ?? [
        (x - before.left) / before.width,
        (y - before.top) / before.height,
      ];
      if (first && style.width === "") {
        fitting.current = before.width;
      }
      Object.assign(
        style,
        times === 1
          ? { width: "", maxWidth: "", maxHeight: "" }
          : { width: `${fitting.current * times}px`, maxWidth: "none", maxHeight: "none" },
      );
      const after = picture.current.getBoundingClientRect();
      frame.current.scrollLeft += after.left + held[0] * after.width - x;
      frame.current.scrollTop += after.top + held[1] * after.height - y;
      return held;
    },
    {
      target: frame,
      // A pinch alone, and of fingers: on a desktop the browser zooms.
      enabled: navigator.maxTouchPoints > 0,
      pinchOnWheel: false,
      pointer: { touch: true },
      eventOptions: { passive: false },
      scaleBounds: { min: 1, max: 8 },
    },
  );
  return (
    <div
      ref={frame}
      className="grid min-h-0 flex-1 grid-cols-1 grid-rows-1 place-items-center-safe overflow-auto overscroll-y-contain p-4"
    >
      <img
        ref={picture}
        src={url}
        alt={name}
        {...wholePicture(name)}
        className="max-h-full max-w-full rounded-md object-contain"
      />
    </div>
  );
}

/** Draws what is in a file. The lines of a text can be found by their numbers. */
export function FileView({ path, content, kept, wrap = true, marked, handle }: FileViewProps) {
  switch (content._tag) {
    case "Coming":
      return <div className="min-h-0 flex-1" />;
    case "Picture":
      return <Picture key={content.url} url={content.url} name={PosixPath.name(path)} />;
    case "Said":
      return <p className="m-auto p-6 text-xs text-muted-foreground">{content.words}</p>;
    case "Text":
      return (
        <AnchoredScroll
          kept={kept}
          // The keys scroll what has the focus.
          tabIndex={-1}
          {...(handle === undefined ? {} : { handle })}
          className={cn(
            "min-h-0 flex-1 cursor-text overflow-auto overscroll-y-contain px-3 py-2 font-mono text-(length:--font-size-code,var(--text-xs)) leading-relaxed outline-none",
            !wrap && "overscroll-x-contain",
          )}
        >
          <CodeLines code={content.code} path={path}>
            {(lines) => (
              <div
                className={cn(
                  "grid gap-x-3",
                  wrap ? "grid-cols-[auto_minmax(0,1fr)]" : "w-max min-w-full grid-cols-[auto_1fr]",
                )}
              >
                {lines.map(({ key, content: words }) => (
                  <div key={key} className="contents">
                    <span aria-hidden className="text-right text-faint-foreground tabular-nums select-none">
                      {key + 1}
                    </span>
                    <code
                      data-anchor={key + 1}
                      className={cn(
                        "block min-h-[1lh]",
                        wrap ? "wrap-anywhere whitespace-pre-wrap" : "whitespace-pre",
                        marked === key + 1 && "animate-led-here",
                      )}
                    >
                      <span data-find="">{words}</span>
                    </code>
                  </div>
                ))}
              </div>
            )}
          </CodeLines>
        </AnchoredScroll>
      );
  }
}
