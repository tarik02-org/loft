import { useStart } from "@loft/plugin/client/start";
import type { Attachment } from "@loft/domain/Attachment";
import { AUTHORS } from "@loft/domain/Citation";
import type { Step } from "@loft/domain/Citation";
import { commentedLabel } from "@loft/domain/LineComment";
import type { Commented } from "@loft/domain/LineComment";
import { mentionsIn } from "@loft/domain/Mention";
import type { Mention } from "@loft/domain/Mention";
import { parseFragmentId } from "@loft/domain/Reference";
import type { Fragment } from "@loft/domain/Reference";
import { WithMentions } from "@loft/ui/MentionLink";
import { AloneContext } from "@loft/ui/MentionChip";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { FewLines } from "@loft/ui/LineCommentField";
import { exactly, Timestamp } from "@loft/ui/parts";
import { Tip } from "@loft/ui/Tip";
import { cn } from "@loft/ui/utils";
import * as Excerpt from "@loft/utils/Excerpt";
import { useNavigate } from "@tanstack/react-router";
import { ChevronRightIcon, QuoteIcon } from "lucide-react";
import { createContext, useContext, useState } from "react";
import type { ReactNode } from "react";

import { useThread } from "@loft/client/queries/broughtThreads";
import { fromOf, useCited, useCitedAt } from "@loft/client/thread/cited";
import type { CitedPlace, CitedWords } from "@loft/client/thread/cited";
import { Files } from "#/components/timeline/Files.tsx";
import { CITED } from "@loft/ui/flight";
import { showReference } from "@loft/client/thread/showReference";

/** A tip is to be read, not to be scrolled. */
const LONGEST_TIP = 700;

function useOpen(fragment: Fragment | undefined): () => void {
  const navigate = useNavigate();
  const start = useStart();
  return () => {
    if (fragment !== undefined) {
      start(
        showReference(fragment, (threadId) => {
          void navigate({ to: "/threads/$threadId", params: { threadId }, search: { settings: undefined } });
        }),
      );
    }
  };
}

export const citationLook = (className?: string) =>
  cn(
    "rounded-md bg-foreground/[0.08] box-decoration-clone px-1.5 py-0.5 text-[0.93em] text-foreground wrap-anywhere",
    className,
  );

/** A place that a text speaks of, in its line: how the words there begin, which lead to them. */
export function Citation({ mention }: { readonly mention: Mention }) {
  const { words } = useCited(mention);
  const open = useOpen(parseFragmentId(mention.id));
  const comment = mention.plugin === undefined ? (mention.comment ?? "") : "";
  return (
    <>
      <Tip whenCut={words.length <= mention.label.length} says={Excerpt.start(words, LONGEST_TIP)}>
        <button
          type="button"
          className="inline-flex max-w-64 cursor-pointer items-center gap-1 rounded-sm align-bottom font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          onClick={open}
        >
          <QuoteIcon aria-hidden className="size-3 shrink-0 text-icon-muted" />
          <span className="truncate">{mention.label}</span>
        </button>
      </Tip>
      {comment !== "" && (
        <span className="whitespace-pre-wrap">
          {" "}
          <WithMentions text={comment} />
        </span>
      )}
    </>
  );
}

/** Words of somebody in a text. What leads to none is only what its writer calls it. */
function InText({ mention }: { readonly mention: Mention }) {
  const isAlone = useContext(AloneContext);
  const { isKnown } = useCited(mention);
  return isAlone && isKnown ? (
    <CitationBlock place={mention} />
  ) : isKnown ? (
    <span className={citationLook()}>
      <Citation mention={mention} />
    </span>
  ) : (
    mention.label
  );
}
export const renderCitation = (mention: Mention): ReactNode => <InText mention={mention} />;

/** Of more there is nothing to see, and a long output would make the page slow. */
const LONGEST_SHOWN = 1000;

interface QuotedProps {
  /** Whose it is, or where from. */
  readonly from: ReactNode;
  /** All of it, for what is cut here. */
  readonly tip: string;
  /** None where there is nothing to lead to any more. */
  readonly onOpen: (() => void) | undefined;
  readonly quoted: ReactNode;
  /** What came with it. */
  readonly files?: ReadonlyArray<Attachment>;
  /** What is said of it. */
  readonly children?: ReactNode;
}

const NO_FILES: ReadonlyArray<Attachment> = [];

/** Something quoted below a text, which leads to where it is, with what is said of it under it. */
function Quoted({ from, tip, onOpen, quoted, files = NO_FILES, children }: QuotedProps) {
  return (
    <div {...{ [CITED]: "" }} className="min-w-0 text-(length:--font-size-prose) leading-(--leading-prose)">
      <blockquote className="border-s-2 border-foreground/20 ps-3 text-muted-foreground">
        {from}
        <Tip whenCut says={tip}>
          <button
            type="button"
            disabled={onOpen === undefined}
            className="line-clamp-3 w-full cursor-pointer rounded-sm text-start wrap-anywhere whitespace-pre-line outline-none enabled:hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-text"
            onClick={onOpen}
          >
            {quoted}
          </button>
        </Tip>
        {files.length > 0 && (
          <div className="pt-1.5 text-foreground [&_img]:max-h-40">
            <Files files={files} />
          </div>
        )}
      </blockquote>
      {children}
    </div>
  );
}

/** One place on the way of words, which leads there while there is such a thread. */
function StepOfWay({ step: { id, who, title, at } }: { readonly step: Step }) {
  const fragment = parseFragmentId(id);
  const { thread, isAsked } = useThread(fragment?.threadId);
  const isThere = thread !== undefined;
  const open = useOpen(fragment);
  const says = `${AUTHORS[who]} · ${title}`;
  return (
    <Tip says={`${says}\n${exactly(at)}${isThere || isAsked ? "" : "\nThe thread was deleted"}`}>
      {isThere ? (
        <button
          type="button"
          className="min-w-0 cursor-pointer truncate rounded-sm outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          onClick={open}
        >
          {says}
        </button>
      ) : (
        <span className="min-w-0 truncate">{says}</span>
      )}
    </Tip>
  );
}

/** Through which places words came, from where they were said. */
const Way = ({ steps }: { readonly steps: ReadonlyArray<Step> }) => (
  <ol aria-label="The way it came" className="flex min-w-0 flex-wrap items-center gap-x-1 text-xs">
    {steps.map((step, index) => (
      <li key={step.id} className="flex max-w-full min-w-0 items-center gap-1">
        {index > 0 && <ChevronRightIcon aria-hidden className="size-3 shrink-0" />}
        <StepOfWay step={step} />
      </li>
    ))}
  </ol>
);

/** Whose words they are, from which thread, and when. The way that they came by is behind a press. */
function From({ cited }: { readonly cited: CitedWords }) {
  const { at, way = [] } = cited;
  const [isOpen, setOpen] = useState(false);
  const from = fromOf(cited);
  const between = way.length - 1;
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs">
        {from.length > 0 && <span className="min-w-0 truncate">{from.join(" · ")}</span>}
        {at !== undefined && (
          <>
            {from.length > 0 && <span aria-hidden>·</span>}
            <Timestamp at={at} />
          </>
        )}
        {between > 0 && (
          <button
            type="button"
            aria-expanded={isOpen}
            className="flex cursor-pointer items-center gap-0.5 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => {
              setOpen(!isOpen);
            }}
          >
            <FoldChevron isOpen={isOpen} className="size-3 shrink-0" />
            Handed on {between === 1 ? "once" : `${between} times`}
          </button>
        )}
      </div>
      {between > 0 && (
        <Fold open={isOpen}>
          <div className="grid gap-1 pt-0.5 pb-1">
            <Way steps={way} />
            {way.map(
              ({ id, who: by, comment }) =>
                comment !== undefined && (
                  <p key={id} className="text-xs wrap-anywhere whitespace-pre-wrap">
                    {AUTHORS[by]}: <WithMentions text={comment} />
                  </p>
                ),
            )}
          </div>
        </Fold>
      )}
    </>
  );
}

/** Words that somebody said elsewhere, as they stand in a message, a report, a call, a question or an answer. */
export function CitationBlock({ place, children }: { readonly place: CitedPlace; readonly children?: ReactNode }) {
  const cited = useCited(place);
  const { words, way, files = [] } = cited;
  const there = useCitedAt(place, way);
  const open = useOpen(there);
  return (
    <Quoted
      from={<From cited={cited} />}
      tip={Excerpt.start(words, LONGEST_TIP)}
      onOpen={there === undefined ? undefined : open}
      quoted={Excerpt.clip(words, LONGEST_SHOWN)}
      files={files}
    >
      {children}
    </Quoted>
  );
}

/** Leads to lines of changes, or to a file in them, where there are tabs that show them. */
export const ShowLinesContext = createContext<(lines: Commented) => void>(() => undefined);

/** Lines of changes below a text, as the diff had them, or the file that is meant. */
function LinesBlock({ lines, children }: { readonly lines: Commented; readonly children?: ReactNode }) {
  const show = useContext(ShowLinesContext);
  const [page] = lines.of._tag === "Mentioned" ? mentionsIn(lines.of.mention) : [];
  const where = [commentedLabel(lines), ...(page === undefined ? [] : [page.label])].join(" · ");
  const open = () => {
    show(lines);
  };
  return (
    <Quoted
      from={
        <Tip whenCut says={where}>
          <button
            type="button"
            className="block max-w-full cursor-pointer truncate rounded-sm text-xs tabular-nums outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            onClick={open}
          >
            {where}
          </button>
        </Tip>
      }
      tip={
        lines._tag === "File" ? lines.path : Excerpt.start(lines.lines.map(({ text }) => text).join("\n"), LONGEST_TIP)
      }
      onOpen={open}
      quoted={lines._tag === "File" ? "The whole file" : <FewLines {...lines} />}
    >
      {children}
    </Quoted>
  );
}

interface Said {
  /** What is said of it. */
  readonly comment: string;
}

/** What a message quotes below its text, in the order that it is there. Each is drawn with what goes under it. */
export const citedBlocks = <Words extends CitedPlace & Said, Lines extends Commented & Said>(
  citations: ReadonlyArray<Words>,
  lineComments: ReadonlyArray<Lines>,
) => [
  ...citations.map((of) => ({
    of,
    label: of.label,
    comment: of.comment,
    draw: (said: ReactNode) => <CitationBlock place={of}>{said}</CitationBlock>,
  })),
  ...lineComments.map((of) => ({
    of,
    label: commentedLabel(of),
    comment: of.comment,
    draw: (said: ReactNode) => <LinesBlock lines={of}>{said}</LinesBlock>,
  })),
];
