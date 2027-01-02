import { showHidden } from "@loft/domain/hiddenText";
import { LONGEST_LETTER } from "@loft/domain/Request";
import type { Letter } from "@loft/domain/Request";
import { InlineButton } from "@loft/ui/button";
import { Markdown } from "@loft/ui/Markdown";
import { Textarea } from "@loft/ui/textarea";
import type { ComponentProps } from "react";

interface LetterFactsProps {
  readonly of: Letter;
  readonly text: string;
  /** What the person makes of it, while they are at that. */
  readonly written: string | null;
  /** `null` for what the agent wrote. */
  readonly onWrite: (text: string | null) => void;
  readonly wraps: ComponentProps<typeof Markdown>["wraps"];
}

/** What is sent as the person: where it goes, what it answers, and as it will stand there, or to write it anew. */
export function LetterFacts({ of: { to, within, as, answers }, text, written, onWrite, wraps }: LetterFactsProps) {
  return (
    <>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">To</dt>
        <dd className="wrap-anywhere">
          {showHidden(to)} <span className="text-muted-foreground">· {showHidden(within)}</span>
        </dd>
        {answers !== undefined && (
          <>
            <dt className="text-muted-foreground">Answers</dt>
            <dd className="line-clamp-3 border-l-2 pl-3 text-muted-foreground wrap-anywhere">
              {showHidden(answers.by)}: {showHidden(answers.text)}
            </dd>
          </>
        )}
      </dl>
      <div className="grid gap-1">
        <p className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          {written === null ? "Preview" : "Edited by you"}
          <InlineButton
            tone="muted"
            onClick={() => {
              onWrite(written === null ? text : null);
            }}
          >
            {written === null ? "Edit" : "Undo changes"}
          </InlineButton>
        </p>
        {written === null ? (
          <div className="grid gap-0.5 rounded-lg bg-muted/60 px-3 py-2">
            <p className="text-sm font-medium wrap-anywhere">{showHidden(as)}</p>
            <Markdown showsHidden text={showHidden(text)} wraps={wraps} />
          </div>
        ) : (
          <Textarea
            autoFocus
            aria-label="Message"
            maxLength={LONGEST_LETTER}
            value={written}
            onChange={(event) => {
              onWrite(event.currentTarget.value);
            }}
          />
        )}
      </div>
    </>
  );
}
