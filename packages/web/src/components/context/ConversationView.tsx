import { loft } from "@loft/client/connection/rpc";
import { useContextPart, usePieceText } from "@loft/client/queries/context";
import { useFollowed } from "@loft/client/queries/followed";
import type * as Thread from "@loft/domain/Thread";
import { ConversationKind, estimatedTokens } from "@loft/domain/ThreadContext";
import type { Piece } from "@loft/domain/ThreadContext";
import { useView } from "@loft/plugin/client/view";
import { Choice } from "@loft/ui/Choice";
import { Tip } from "@loft/ui/Tip";
import { Button } from "@loft/ui/button";
import { Disclosure, DisclosurePanel, DisclosureTrigger } from "@loft/ui/disclosure";
import { ListOutline } from "@loft/ui/Outline";
import { Toggle } from "@loft/ui/toggle";
import * as Schema from "effect/Schema";
import { ArrowUpRightIcon, ChevronRightIcon } from "lucide-react";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { EntryList } from "#/components/context/EntryList.tsx";
import { PaneHead, Words } from "@loft/ui/Pane";
import { ReadPart } from "@loft/ui/ReadPart";
import { KINDS, aboutTokens } from "@loft/client/context/contextParts";
import type { ContextRow } from "@loft/client/context/contextParts";
import { ORDERS, besideLabel, entriesOf, ordered, tokensOf, withParts } from "@loft/client/context/contextPieces";
import type { Entry } from "@loft/client/context/contextPieces";
import { showThread } from "#/dock/opening.ts";
import { PanelContext } from "#/dock/panel.ts";
import { wantedInThread } from "@loft/client/thread/wanted";
import { allTokens } from "@loft/domain/usageWords";

/** What is chosen when it is no part: one kind of what was said, or all of it. */
export const CONVERSATION = "conversation";
export const isKind = Schema.is(ConversationKind);

const Order = Schema.Literals(ORDERS);
const ORDER_OPTIONS = [
  { id: "size", name: "Largest first" },
  { id: "time", name: "In order" },
] as const satisfies ReadonlyArray<{ readonly id: typeof Order.Type; readonly name: string }>;
const Read = Schema.NullOr(Schema.String);

const NO_ENTRIES: ReadonlyArray<Entry> = [];
const NO_ROWS: ReadonlyArray<ContextRow> = [];

/** What the conversation is made of. */
const usePieces = (threadId: Thread.ThreadId, withSummedUp: boolean, isShown: boolean) =>
  useFollowed({
    // An effect follows it anew if it is another one.
    stream: useCallback(() => loft["context.pieces"]({ threadId, withSummedUp }), [threadId, withSummedUp]),
    take: (known: ReadonlyArray<Piece> = [], more) => (more.isAnew ? more.pieces : [...known, ...more.pieces]),
    isShown,
  });

/** Leads to a place in the thread. If the thread is in sight, the focus stays with who goes through the list. */
function useGoing(threadId: Thread.ThreadId) {
  const panel = useContext(PanelContext);
  return ({ place }: Pick<Piece, "place">) => {
    wantedInThread.want(threadId, { place, words: [] });
    const isInSight = panel?.dock.api.panels.some(
      ({ api, params }) => api.component === "thread" && api.isVisible && params?.["threadId"] === threadId,
    );
    if (panel !== undefined && isInSight !== true) {
      showThread(panel.dock, threadId);
    }
  };
}

const Toolbar = ({ children }: { readonly children: ReactNode }) => (
  <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-2 py-1.5">{children}</div>
);

interface ReadProps {
  readonly threadId: Thread.ThreadId;
  readonly entry: Entry;
  readonly piece: Piece;
  /** Not where it was open already as the page was loaded. */
  readonly takesFocus: boolean;
  readonly onGo: (piece: Piece) => void;
  readonly onBack: () => void;
}

/** What the agent has of one thing that was said, and of all that came with it. */
function ReadView({ threadId, entry, piece, takesFocus, onGo, onBack }: ReadProps) {
  const { data, error } = usePieceText(threadId, piece);
  const text = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (takesFocus) {
      text.current?.focus({ preventScroll: true });
    }
  }, [takesFocus]);
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  return (
    <>
      <PaneHead
        title={entry.title}
        size={aboutTokens(estimatedTokens(entry.size ?? 0))}
        text={data === undefined ? undefined : [data.text, ...data.beside.map((one) => one.text)].join("\n\n").trim()}
        back={{ label: "Back to the list", onBack, isAlways: true }}
      >
        <Tip says="Show in the thread">
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label="Show in the thread"
            onClick={() => {
              onGo(piece);
            }}
          >
            <ArrowUpRightIcon />
          </Button>
        </Tip>
      </PaneHead>
      <div
        ref={text}
        tabIndex={-1}
        className="grid min-h-0 flex-1 content-start gap-3 overflow-auto overscroll-y-contain p-3 outline-none"
      >
        <ReadPart data={data} error={error}>
          {(read) => (
            <>
              {read.text !== "" && <Words>{read.text}</Words>}
              {read.beside.map(({ kind, count, text: words, leftOut = 0 }) => (
                // What nobody has said anything with is there to be read at once.
                <Disclosure
                  key={kind}
                  open={toggled.has(kind) !== (read.text === "")}
                  onOpenChange={() => {
                    setToggled(
                      (names) => new Set(names.has(kind) ? [...names].filter((one) => one !== kind) : [...names, kind]),
                    );
                  }}
                >
                  <div className="border-t pt-2">
                    <DisclosureTrigger className="group flex w-full items-center gap-1.5 rounded-md py-1 text-start text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <ChevronRightIcon
                        aria-hidden
                        className="size-3.5 shrink-0 text-muted-foreground transition-transform group-aria-expanded:rotate-90 motion-reduce:transition-none"
                      />
                      <span className="flex-1">{besideLabel({ kind, count })}</span>
                      <span className="text-muted-foreground tabular-nums">
                        {aboutTokens(estimatedTokens(piece.beside.find((one) => one.kind === kind)?.size ?? 0))}
                      </span>
                    </DisclosureTrigger>
                    <DisclosurePanel>
                      <div className="grid gap-2 ps-5 pt-1">
                        <Words>{words}</Words>
                        {leftOut > 0 && (
                          <p className="text-xs text-muted-foreground">
                            {allTokens(leftOut)} characters were left out.
                          </p>
                        )}
                      </div>
                    </DisclosurePanel>
                  </div>
                </Disclosure>
              ))}
            </>
          )}
        </ReadPart>
      </div>
    </>
  );
}

interface EntriesProps {
  readonly threadId: Thread.ThreadId;
  readonly title: string;
  /** Of what kind it is all; nothing for all of the conversation. */
  readonly kind: ConversationKind | undefined;
  /** What is not said, but counted to the conversation. */
  readonly rows: ReadonlyArray<ContextRow>;
  /** The tokens of all that the agent has. */
  readonly whole: number;
  /** Whether a summary stands for some. */
  readonly isSummedUp: boolean;
  /** Only what the summary stands for. */
  readonly onlyGone?: boolean;
  /** Beside the title, in place of how many there are. */
  readonly detail?: string | undefined;
  /** Before the order. */
  readonly tools?: ReactNode;
  readonly isShown: boolean;
  /** Opens a part of the context, by its key. */
  readonly onOpen: (key: string) => void;
  readonly onBack: () => void;
}

/** What was said and done, one by one: what takes how much, and the way there. */
function EntriesView({
  threadId,
  title,
  kind,
  rows,
  whole,
  isSummedUp,
  onlyGone = false,
  detail,
  tools,
  isShown,
  onOpen,
  onBack,
}: EntriesProps) {
  const [order, setOrder] = useView("order", Order, "size");
  const [withGone, setWithGone] = useView("summedUp", Schema.Boolean, false);
  const [reading, setReading] = useView(`reading/${onlyGone ? "summedUp" : (kind ?? CONVERSATION)}`, Read, null);
  /** What was read last, and whether somebody has just asked to read it. */
  const [from, setFrom] = useState<string>();
  const [isAsked, setIsAsked] = useState(false);
  const isWithGone = onlyGone || (isSummedUp && withGone);
  const pieces = usePieces(threadId, isWithGone, isShown);
  const go = useGoing(threadId);
  const all = pieces === undefined ? undefined : entriesOf(pieces);
  const said = (all ?? NO_ENTRIES).filter(
    (entry) => (kind === undefined || entry.kind === kind) && (onlyGone ? !entry.isHere : entry.isHere || isWithGone),
  );
  const entries = ordered(kind === undefined && !onlyGone ? withParts(said, rows) : said, order);
  const read = all?.find(({ key }) => key === reading);
  if (read?.piece !== undefined) {
    return (
      <ReadView
        key={read.key}
        threadId={threadId}
        entry={read}
        piece={read.piece}
        takesFocus={isAsked}
        onGo={go}
        onBack={() => {
          setFrom(read.key);
          setReading(null);
        }}
      />
    );
  }
  const counted = onlyGone ? entries : entries.filter(({ isHere }) => isHere);
  return (
    <>
      <PaneHead
        title={title}
        detail={detail ?? (pieces === undefined ? undefined : allTokens(counted.length))}
        size={pieces === undefined ? "" : aboutTokens(tokensOf(counted))}
        back={{ label: "Back to all parts", onBack }}
      />
      <Toolbar>
        {tools}
        <Choice
          label="Order"
          options={ORDER_OPTIONS}
          value={order}
          onChange={(next) => {
            setFrom(undefined);
            setOrder(next);
          }}
        />
        {isSummedUp && !onlyGone && (
          <Toggle
            size="xs"
            variant="pill"
            className="text-xs"
            pressed={withGone}
            onPressedChange={(next) => {
              setFrom(undefined);
              setWithGone(next);
            }}
          >
            Compacted
          </Toggle>
        )}
      </Toolbar>
      {pieces === undefined ? (
        <ListOutline className="pt-2" />
      ) : (
        <EntryList
          // What a person asks for is there at once, and from its beginning.
          key={`${order} ${isWithGone}`}
          label={title}
          entries={entries}
          from={from}
          whole={whole}
          isMixed={!onlyGone}
          onGo={({ leads }) => {
            if ("part" in leads) {
              onOpen(leads.part);
            } else {
              go(leads);
            }
          }}
          onRead={({ key }) => {
            setIsAsked(true);
            setReading(key);
          }}
        />
      )}
    </>
  );
}

interface ConversationViewProps extends Omit<EntriesProps, "title" | "kind" | "onlyGone" | "detail" | "tools"> {
  readonly chosen: ConversationKind | typeof CONVERSATION;
}

export const ConversationView = ({ chosen, ...props }: ConversationViewProps) => (
  <EntriesView
    key={chosen}
    {...props}
    title={chosen === CONVERSATION ? "Messages" : KINDS[chosen]}
    kind={chosen === CONVERSATION ? undefined : chosen}
  />
);

const Side = Schema.Literals(["summary", "gone"]);
const SIDES = [
  { id: "summary", name: "Summary" },
  { id: "gone", name: "What it replaces" },
] as const;

interface SummaryViewProps extends Pick<EntriesProps, "threadId" | "whole" | "isShown" | "onOpen" | "onBack"> {
  readonly row: ContextRow;
  readonly part: NonNullable<ContextRow["part"]>;
}

/** A summary, and what it stands for. */
export function SummaryView({ row, part, ...props }: SummaryViewProps) {
  const [side, setSide] = useView("summary", Side, "summary");
  const { data, error } = useContextPart(props.threadId, part);
  const sides = <Choice label="Summary" options={SIDES} value={side} onChange={setSide} />;
  if (side === "gone") {
    return (
      <EntriesView
        {...props}
        title={row.title}
        detail={row.detail}
        tools={sides}
        kind={undefined}
        rows={NO_ROWS}
        isSummedUp
        onlyGone
      />
    );
  }
  return (
    <>
      <PaneHead
        title={row.title}
        detail={row.detail}
        size={aboutTokens(row.tokens ?? 0)}
        text={data}
        back={{ label: "Back to all parts", onBack: props.onBack }}
      />
      <Toolbar>{sides}</Toolbar>
      <div className="min-h-0 flex-1 overflow-auto overscroll-y-contain p-3">
        <ReadPart data={data} error={error}>
          {(read) => <Words>{read}</Words>}
        </ReadPart>
      </div>
    </>
  );
}
