import { AUTHORS } from "@loft/domain/Citation";
import type { Reference } from "@loft/domain/Reference";
import { saysMore } from "@loft/domain/quotes";
import { Button } from "@loft/ui/button";
import { Timestamp } from "@loft/ui/parts";
import { cn } from "@loft/ui/utils";
import * as Excerpt from "@loft/utils/Excerpt";
import { XIcon } from "lucide-react";

import { useThread } from "../client/known.ts";
import { useStart } from "../client/start.ts";
import { useGoTo } from "../client/GoTo.ts";

/** Words in one line, as far as there is room. */
export const shortened = (words: string, longest: number): string => Excerpt.start(Excerpt.line(words), longest);

/** Something that was said, as it was kept: agents may quote others, and may say something themselves. */
export interface Quoted {
  /** As it was given. */
  readonly text: string;
  /** Where it is from, as far as that is known. */
  readonly reference: Reference | null;
  /** Whether it quotes the words there. Otherwise that is what the agent was answering. */
  readonly isQuoted: boolean;
}

const LONGEST_ANSWERED = 160;

/**
 * Words that something was made of, with whose they are, when and where, which leads there. What an agent said itself is
 * said to be that, with the message that it was answering.
 */
export function Quotation({
  quoted: { text, reference, isQuoted },
  onLeave,
  onDrop,
}: {
  readonly quoted: Quoted;
  /** Called when the person goes to the thread; without it they cannot. */
  readonly onLeave?: () => void;
  readonly onDrop?: () => void;
}) {
  const goTo = useGoTo();
  const start = useStart();
  const { thread, isAsked } = useThread(reference?.threadId);
  const title = thread?.title;
  const words = isQuoted && reference !== null && reference.words !== "" ? reference.words : text;
  const open =
    reference === null || title === undefined || onLeave === undefined
      ? undefined
      : () => {
          onLeave();
          start(goTo.reference(reference));
        };
  return (
    <figure
      className={cn(
        "relative grid min-w-0 gap-1 rounded-e-lg border-s-2 border-foreground/20 px-3 py-1",
        open !== undefined && "transition-colors hover:bg-muted",
        onDrop !== undefined && "pe-9",
      )}
    >
      <blockquote className="max-h-60 overflow-y-auto wrap-anywhere whitespace-pre-wrap">{words}</blockquote>
      {words !== text && saysMore(text, words) && (
        <p className="wrap-anywhere whitespace-pre-wrap text-muted-foreground">{text}</p>
      )}
      {reference !== null && (
        <figcaption className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          {isQuoted ? (
            <span>{AUTHORS[reference.who]}</span>
          ) : (
            <span className="wrap-anywhere">
              In the agent’s words
              {reference.words !== "" && <>, answering “{shortened(reference.words, LONGEST_ANSWERED)}”</>}
            </span>
          )}
          <span aria-hidden>·</span>
          {open === undefined ? (
            <span className="min-w-0 truncate">{title ?? (isAsked ? "" : "The thread was deleted")}</span>
          ) : (
            <button
              type="button"
              aria-label={`Show it in ${title ?? ""}`}
              className="min-w-0 cursor-pointer truncate rounded-sm text-foreground underline-offset-2 outline-none before:absolute before:inset-0 before:rounded-e-lg hover:underline focus-visible:before:ring-2 focus-visible:before:ring-ring"
              onClick={open}
            >
              {title}
            </button>
          )}
          <span aria-hidden>·</span>
          <Timestamp at={reference.at} className="relative" />
        </figcaption>
      )}
      {onDrop !== undefined && (
        <Button
          size="icon-xs"
          variant="ghost-muted"
          className="absolute end-1 top-1"
          aria-label={`Remove this reason: ${shortened(words, 40)}`}
          title="Remove this reason"
          onClick={onDrop}
        >
          <XIcon />
        </Button>
      )}
    </figure>
  );
}
