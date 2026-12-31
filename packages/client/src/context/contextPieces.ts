import type { CallId } from "@loft/domain/CallId";
import type { ItemPlace } from "@loft/domain/Search";
import { estimatedTokens } from "@loft/domain/ThreadContext";
import type { BesideKind, ConversationKind, IncomingFrom, Piece } from "@loft/domain/ThreadContext";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Plural from "@loft/utils/Plural";

import type { ContextRow } from "#/context/contextParts.ts";
import { callLabel } from "#/timeline/toolLabels.ts";

/** One thing in the conversation, as a row of its list. */
export interface Entry {
  readonly key: string;
  /** None for a part. */
  readonly kind: ConversationKind | undefined;
  readonly title: string;
  /** Whose it is, or what. */
  readonly who: string;
  readonly beside: string | undefined;
  /** In bytes; `undefined` where nobody can say. */
  readonly size: number | undefined;
  /** Milliseconds since the epoch. */
  readonly at: number;
  /** Whether the agent still has it. */
  readonly isHere: boolean;
  /** What it leads to: a place in the thread, or a part of the context, by its key. */
  readonly leads: { readonly place: ItemPlace } | { readonly part: string };
  /** What can be read of it. */
  readonly piece: Piece | undefined;
}

export const ORDERS = ["size", "time"] as const;
type Order = (typeof ORDERS)[number];

const WHO: Record<Exclude<ConversationKind, "incoming">, string> = {
  person: "You",
  answer: "Answer",
  thinking: "Thinking",
  call: "Call",
  result: "Result",
  image: "Image",
};
const FROM: Record<IncomingFrom, string> = {
  agent: "Agent",
  automation: "Automation",
  outside: "Outside",
  subagent: "Subagent",
  project: "Project",
  outcome: "Outcome",
  woken: "Event",
  restart: "Loft",
};

const BESIDE: Record<BesideKind, readonly [one: string, many: string]> = {
  quotations: ["quotation", "quotations"],
  comments: ["comment on lines", "comments on lines"],
  captures: ["capture", "captures"],
  files: ["file", "files"],
  folders: ["folder", "folders"],
  tickets: ["thing to read", "things to read"],
  credentials: ["secret", "secrets"],
  events: ["event", "events"],
};
export const besideLabel = ({ kind, count }: { readonly kind: BesideKind; readonly count: number }): string =>
  Plural.count(count, ...BESIDE[kind]);

/** As people read it, more or less: without most signs of Markdown, in one line. */
const plainWords = (text: string): string =>
  Excerpt.line(
    text
      .replaceAll(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replaceAll(/^\s*(?:#{1,6}|>|[-*+]|\d+\.|```\w*)\s+/gm, "")
      .replaceAll(/\*\*|`+/g, ""),
  );

const keyOf = ({ position, kind, index }: Pick<Piece, "position" | "kind" | "index">): string =>
  `${position}/${kind}/${index}`;

const callIdOf = ({ place }: Piece): CallId | undefined => (place._tag === "Call" ? place.callId : undefined);

/** A call or its result, called as in the thread. */
const calledLabel = (callId: CallId, piece: Piece, called: Piece | undefined, isFailed: boolean): string =>
  callLabel({
    call: { callId, name: piece.tool ?? "", arguments: called?.arguments ?? {} },
    status: isFailed ? "failed" : "done",
  });

/** What is said and done as rows, in the order it was. */
export function entriesOf(pieces: ReadonlyArray<Piece>): ReadonlyArray<Entry> {
  const calls = new Map(pieces.flatMap((piece) => (piece.kind === "call" ? [[callIdOf(piece), piece] as const] : [])));
  const failed = new Set(pieces.flatMap((piece) => (piece.isError === true ? [callIdOf(piece)] : [])));
  return pieces.map((piece): Entry => {
    const { kind, from, words, size, at, isHere, place, beside } = piece;
    const callId = callIdOf(piece);
    const who = kind === "incoming" ? FROM[from ?? "agent"] : WHO[kind];
    const isWork = kind === "call" || kind === "result";
    return {
      key: keyOf(piece),
      kind,
      title:
        (isWork && callId !== undefined
          ? calledLabel(callId, piece, calls.get(callId), failed.has(callId))
          : plainWords(words)) || (from === "restart" ? "Loft was restarted" : who),
      who,
      beside: beside.length === 0 ? undefined : beside.map(besideLabel).join(", "),
      size: size ?? undefined,
      at,
      isHere,
      leads: { place },
      piece: size === null ? undefined : piece,
    };
  });
}

/** What else is counted to the conversation, among what was said: each before the first that is later. */
export function withParts(entries: ReadonlyArray<Entry>, rows: ReadonlyArray<ContextRow>): ReadonlyArray<Entry> {
  const parts = rows.flatMap(({ key, title, detail, isCounted, part }): ReadonlyArray<Entry> =>
    part === undefined || part.size === 0
      ? []
      : [
          {
            key,
            kind: undefined,
            title,
            who: detail ?? "Loft",
            beside: undefined,
            size: part.size,
            at: part.toldAt,
            isHere: isCounted,
            leads: { part: key },
            piece: undefined,
          },
        ],
  );
  const later = Map.groupBy(parts, ({ at }) => entries.findIndex((entry) => entry.at >= at));
  return [...entries.flatMap((entry, index) => [...(later.get(index) ?? []), entry]), ...(later.get(-1) ?? [])];
}

/** Of the same size, what was first is first; those of no known size are last. */
export const ordered = (entries: ReadonlyArray<Entry>, order: Order): ReadonlyArray<Entry> =>
  order === "time" ? entries : entries.toSorted((one, other) => (other.size ?? -1) - (one.size ?? -1));

/** All of them together, rounded as the rows of the parts are: once for each kind. */
export const tokensOf = (entries: ReadonlyArray<Entry>): number =>
  [...Map.groupBy(entries, ({ kind, key }) => kind ?? key).values()].reduce(
    (sum, alike) => sum + estimatedTokens(alike.reduce((bytes, { size = 0 }) => bytes + size, 0)),
    0,
  );
