import type { ToolFacts } from "@loft/domain/ToolFacts";
import type { ToolCall } from "@loft/domain/Thread";
import { useLayoutEffect, useRef } from "react";

import { PrintedText } from "#/text/FileName.tsx";

const FOLLOW_SLACK = 8;

/** Output that stays at its end while more comes, until it is scrolled up. */
export function Output({
  text,
  sgr,
  of: {
    arguments: { at, cwd },
  },
}: {
  readonly text: string;
  readonly sgr?: ToolFacts["sgr"];
  readonly of: ToolCall;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  useLayoutEffect(() => {
    if (following.current && scroller.current !== null) {
      scroller.current.scrollTop = scroller.current.scrollHeight;
    }
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- new text is what moves the end to scroll to
  }, [text]);
  return (
    <div
      ref={scroller}
      data-find=""
      data-answer=""
      className="max-h-80 overflow-auto text-muted-foreground"
      onScroll={({ currentTarget: { scrollHeight, scrollTop, clientHeight } }) => {
        following.current = scrollHeight - scrollTop - clientHeight <= FOLLOW_SLACK;
      }}
    >
      <PrintedText
        text={text}
        sgr={sgr}
        {...(typeof at === "string" ? { at } : {})}
        {...(typeof cwd === "string" ? { from: cwd } : {})}
      />
    </div>
  );
}
