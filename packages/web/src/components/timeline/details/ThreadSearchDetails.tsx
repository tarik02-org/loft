import { answerOf } from "@loft/client/timeline/callTexts";
import type { Call } from "@loft/client/timeline/callTexts";
import { textIn } from "@loft/client/timeline/toolCalls";
import { parseMentionHref } from "@loft/domain/Mention";
import { ABOUT_SET_OFF } from "@loft/domain/setOff";
import { ThreadId } from "@loft/domain/Thread";
import { Badge } from "@loft/ui/badge";
import { within } from "@loft/ui/kept";
import type { Toggles } from "@loft/ui/kept";
import { Markdown } from "@loft/ui/Markdown";
import { cn } from "@loft/ui/utils";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MessagesSquareIcon } from "lucide-react";
import { useContext } from "react";
import type { ReactNode } from "react";

import { TimelineContext } from "#/components/timeline/context.ts";
import { MONO } from "#/components/timeline/details/mono.ts";
import { Problem } from "#/components/timeline/details/Problem.tsx";

const decodeJsonString = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.String));

const unquoteInline = (text: string): string =>
  text.startsWith('"') && text.endsWith('"') ? Option.getOrElse(decodeJsonString(text), () => text) : text;

const unSetOffLine = (line: string): string => (line.startsWith("> ") ? line.slice(2) : line === ">" ? "" : line);

function markedWords(line: string, query: string | undefined): ReactNode {
  const terms = [
    ...new Set(
      (query ?? "")
        .trim()
        .split(/\s+/)
        .map((word) => word.toLowerCase())
        .filter((word) => word.length > 0),
    ),
  ].toSorted((a, b) => b.length - a.length);
  if (terms.length === 0) {
    return line;
  }
  const lower = line.toLowerCase();
  const parts: Array<ReactNode> = [];
  let cursor = 0;
  while (cursor < line.length) {
    let bestAt = -1;
    let bestLen = 0;
    for (const term of terms) {
      const at = lower.indexOf(term, cursor);
      if (at !== -1 && (bestAt === -1 || at < bestAt || (at === bestAt && term.length > bestLen))) {
        bestAt = at;
        bestLen = term.length;
      }
    }
    if (bestAt === -1) {
      parts.push(line.slice(cursor));
      break;
    }
    if (bestAt > cursor) {
      parts.push(line.slice(cursor, bestAt));
    }
    parts.push(
      <mark key={bestAt} className="rounded-xs bg-warning/25 text-inherit">
        {line.slice(bestAt, bestAt + bestLen)}
      </mark>,
    );
    cursor = bestAt + bestLen;
  }
  return parts;
}

interface SearchHit {
  readonly position: string;
  readonly speaker: string;
  readonly at: string;
  readonly text: string;
}

interface SearchThreadGroup {
  readonly title: string;
  readonly threadId: ThreadId;
  readonly isCurrent: boolean;
  readonly hits: ReadonlyArray<SearchHit>;
  readonly earlier?: string;
}

type ParsedSearch =
  | { readonly _tag: "Empty" }
  | { readonly _tag: "Found"; readonly groups: ReadonlyArray<SearchThreadGroup>; readonly moreNote?: string };

const THREAD_HEAD = /^# (.+) \((loft:thread\/([^)]+))\)$/;
const HIT_LINE = /^- (\d+), ([^,]+), (\d{4}-\d\d-\d\d \d\d:\d\d): (.*)$/;
const EARLIER_LINE = /^- and (\d+) earlier$/;
const MORE_NOTE = /^\[There is more: .+\]$/;

function parseSearchThreads(output: string): ParsedSearch | undefined {
  const trimmed = output.trim();
  if (trimmed === "Nothing was found.") {
    return { _tag: "Empty" };
  }
  const blocks = trimmed.split("\n\n");
  let moreNote: string | undefined;
  const last = blocks.at(-1);
  if (last !== undefined && MORE_NOTE.test(last)) {
    moreNote = last.slice(1, -1);
    blocks.pop();
  }
  if (blocks.length === 0) {
    return undefined;
  }
  const groups: Array<SearchThreadGroup> = [];
  for (const block of blocks) {
    const [head, ...rest] = block.split("\n");
    const matched = head === undefined ? null : THREAD_HEAD.exec(head);
    if (matched === null) {
      return undefined;
    }
    const rawTitle = matched[1] ?? "";
    const id = matched[3] ?? "";
    const hits: Array<SearchHit> = [];
    let earlier: string | undefined;
    for (const line of rest) {
      const hit = HIT_LINE.exec(line);
      if (hit !== null) {
        hits.push({
          position: hit[1] ?? "",
          speaker: hit[2] ?? "",
          at: hit[3] ?? "",
          text: unquoteInline(hit[4] ?? ""),
        });
        continue;
      }
      const more = EARLIER_LINE.exec(line);
      if (more !== null && earlier === undefined) {
        earlier = `and ${more[1]} earlier`;
        continue;
      }
      return undefined;
    }
    if (hits.length === 0) {
      return undefined;
    }
    groups.push({
      title: unquoteInline(rawTitle),
      threadId: ThreadId.make(id),
      isCurrent: rawTitle === "This conversation",
      hits,
      ...(earlier === undefined ? {} : { earlier }),
    });
  }
  return { _tag: "Found", groups, ...(moreNote === undefined ? {} : { moreNote }) };
}

type ReadBlock =
  | { readonly _tag: "Quoted"; readonly key: string; readonly text: string }
  | { readonly _tag: "Note"; readonly key: string; readonly text: string };

interface ReadThreadEntry {
  readonly position: string;
  readonly at: string;
  readonly heading?: string;
  readonly isToolResult: boolean;
  readonly rawBody?: string;
  readonly blocks: ReadonlyArray<ReadBlock>;
}

interface ParsedReadThread {
  readonly title: string;
  readonly entries: ReadonlyArray<ReadThreadEntry>;
  readonly leftNote?: string;
}

const READ_HEAD = /^# Thread: (.+)$/;
const ENTRY_HEAD = /^\((\d+), (\d{4}-\d\d-\d\d \d\d:\d\d)\)$/;
const LEFT_NOTE = /^\[There was no room for those at .+\]$/;
const TOOL_RESULT_HEAD = /^\[.+ (?:answered|failed)\]$/;

function parseReadEntry(block: string): ReadThreadEntry | undefined {
  const [head, ...rest] = block.split("\n");
  const matched = head === undefined ? null : ENTRY_HEAD.exec(head);
  if (matched === null) {
    return undefined;
  }
  const position = matched[1] ?? "";
  const at = matched[2] ?? "";
  const first = rest[0];
  if (first === undefined) {
    return { position, at, isToolResult: false, blocks: [] };
  }
  if (TOOL_RESULT_HEAD.test(first)) {
    const bodyLines = rest.slice(1).map(unSetOffLine);
    return {
      position,
      at,
      heading: first.slice(1, -1),
      isToolResult: true,
      ...(bodyLines.length === 0 ? {} : { rawBody: bodyLines.join("\n") }),
      blocks: [],
    };
  }
  const hasHeading = first.startsWith("## ");
  const heading = hasHeading ? first.slice(3) : undefined;
  const contentLines = hasHeading ? rest.slice(1) : rest;
  const blocks: Array<ReadBlock> = [];
  const seen = new Map<string, number>();
  const keyFor = (tag: string, text: string) => {
    const base = `${tag}:${text.slice(0, 32)}`;
    const nth = seen.get(base) ?? 0;
    seen.set(base, nth + 1);
    return nth === 0 ? base : `${base}#${nth}`;
  };
  let quoted: Array<string> = [];
  const flushQuoted = () => {
    const text = quoted.join("\n").trim();
    quoted = [];
    if (text !== "") {
      blocks.push({ _tag: "Quoted", key: keyFor("q", text), text });
    }
  };
  for (const line of contentLines) {
    if (line.startsWith("> ") || line === ">") {
      quoted.push(unSetOffLine(line));
    } else if (line.trim() !== "") {
      flushQuoted();
      blocks.push({ _tag: "Note", key: keyFor("n", line), text: line });
    } else if (quoted.length > 0) {
      quoted.push("");
    }
  }
  flushQuoted();
  return {
    position,
    at,
    ...(heading === undefined ? {} : { heading }),
    isToolResult: false,
    blocks,
  };
}

function parseReadThread(output: string): ParsedReadThread | undefined {
  const trimmed = output.trim();
  const firstBreak = trimmed.indexOf("\n\n");
  const headLine = firstBreak === -1 ? trimmed : trimmed.slice(0, firstBreak);
  const headMatch = READ_HEAD.exec(headLine);
  if (headMatch === null) {
    return undefined;
  }
  const title = unquoteInline(headMatch[1] ?? "");
  let body = firstBreak === -1 ? "" : trimmed.slice(firstBreak + 2);
  if (body.startsWith(ABOUT_SET_OFF)) {
    body = body.slice(ABOUT_SET_OFF.length).replace(/^\n+/, "");
  }
  let leftNote: string | undefined;
  const lastBreak = body.lastIndexOf("\n\n");
  const tail = lastBreak === -1 ? body : body.slice(lastBreak + 2);
  if (LEFT_NOTE.test(tail)) {
    leftNote = tail.slice(1, -1);
    body = lastBreak === -1 ? "" : body.slice(0, lastBreak);
  }
  if (body.trim() === "") {
    return leftNote === undefined ? undefined : { title, entries: [], leftNote };
  }
  const chunks = body.split(/\n\n(?=\(\d+, \d{4}-\d\d-\d\d \d\d:\d\d\)\n)/);
  const entries: Array<ReadThreadEntry> = [];
  for (const chunk of chunks) {
    const entry = parseReadEntry(chunk);
    if (entry === undefined) {
      return undefined;
    }
    entries.push(entry);
  }
  return { title, entries, ...(leftNote === undefined ? {} : { leftNote }) };
}

function SearchThreadsView({ content }: { readonly content: Call }) {
  const { openThread } = useContext(TimelineContext);
  const output = answerOf(content);
  const who = textIn(content.call, "who");
  const words = textIn(content.call, "words");
  const parsed = parseSearchThreads(output);
  if (parsed === undefined) {
    return (
      <pre data-find="" data-answer="" className={cn(MONO, "max-h-80 overflow-auto text-muted-foreground")}>
        {output}
      </pre>
    );
  }
  return (
    <div className="my-1 max-h-80 space-y-2 overflow-auto overscroll-y-contain text-xs select-text">
      {who !== undefined && (
        <div className="flex flex-wrap gap-1">
          <Badge data-find="" variant="secondary" size="sm" className="h-auto py-0.5 sm:h-auto">
            {who}
          </Badge>
        </div>
      )}
      {parsed._tag === "Empty" ? (
        <p data-find="" data-answer="" className="text-muted-foreground">
          No results.
        </p>
      ) : (
        <>
          {parsed.groups.map((group) => (
            <section
              key={`${group.threadId}:${group.title}`}
              className="overflow-hidden rounded-md border border-border/70 bg-muted/45"
            >
              <div className="flex min-w-0 items-center justify-between gap-2 border-b border-border/60 px-2.5 py-1.5">
                {group.isCurrent ? (
                  <span data-find="" data-answer="" className="flex min-w-0 items-center gap-1.5 font-medium">
                    <MessagesSquareIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="wrap-anywhere text-foreground/90">{group.title}</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    data-find=""
                    data-answer=""
                    className="flex min-w-0 cursor-pointer items-center gap-1.5 text-start font-medium text-foreground/90 hover:text-foreground hover:underline"
                    onClick={() => {
                      openThread(group.threadId);
                    }}
                  >
                    <MessagesSquareIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="wrap-anywhere">{group.title}</span>
                  </button>
                )}
              </div>
              <ul className="divide-y divide-border/50">
                {group.hits.map((hit) => (
                  <li key={`${hit.position}:${hit.at}`} className="space-y-0.5 px-2.5 py-1.5">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-2xs text-muted-foreground">
                      <span className="font-mono text-faint-foreground tabular-nums">#{hit.position}</span>
                      <span data-find="" data-answer="" className="font-medium text-foreground/75">
                        {hit.speaker}
                      </span>
                      <span className="font-mono text-faint-foreground tabular-nums">{hit.at}</span>
                    </div>
                    <p data-find="" data-answer="" className="leading-relaxed wrap-anywhere text-foreground/90">
                      {markedWords(hit.text, words)}
                    </p>
                  </li>
                ))}
                {group.earlier !== undefined && (
                  <li data-find="" data-answer="" className="px-2.5 py-1 text-2xs text-muted-foreground">
                    {group.earlier}
                  </li>
                )}
              </ul>
            </section>
          ))}
          {parsed.moreNote !== undefined && (
            <p data-find="" data-answer="" className="text-2xs text-muted-foreground">
              {parsed.moreNote}
            </p>
          )}
        </>
      )}
    </div>
  );
}

function ReadThreadView({ content, wraps }: { readonly content: Call; readonly wraps: Toggles }) {
  const { openThread } = useContext(TimelineContext);
  const output = answerOf(content);
  const parsed = parseReadThread(output);
  if (parsed === undefined) {
    return (
      <pre data-find="" data-answer="" className={cn(MONO, "max-h-80 overflow-auto text-muted-foreground")}>
        {output}
      </pre>
    );
  }
  const threadHref = textIn(content.call, "thread");
  const target = threadHref === undefined ? undefined : parseMentionHref(threadHref.trim());
  const linkedId = target !== undefined && target.plugin === undefined && target.kind === "thread" ? target.id : null;
  return (
    <div className="my-1 max-h-96 space-y-2 overflow-auto overscroll-y-contain text-xs select-text">
      <section className="overflow-hidden rounded-md border border-border/70 bg-muted/45">
        <div className="flex min-w-0 items-center justify-between gap-2 border-b border-border/60 px-2.5 py-1.5">
          {linkedId !== null ? (
            <button
              type="button"
              data-find=""
              data-answer=""
              className="flex min-w-0 cursor-pointer items-center gap-1.5 text-start font-medium text-foreground/90 hover:text-foreground hover:underline"
              onClick={() => {
                openThread(ThreadId.make(linkedId));
              }}
            >
              <MessagesSquareIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="wrap-anywhere">{parsed.title}</span>
            </button>
          ) : (
            <span data-find="" data-answer="" className="flex min-w-0 items-center gap-1.5 font-medium">
              <MessagesSquareIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="wrap-anywhere text-foreground/90">{parsed.title}</span>
            </span>
          )}
        </div>
        {parsed.entries.length > 0 && (
          <ul className="divide-y divide-border/50">
            {parsed.entries.map((entry) => (
              <li key={`${entry.position}:${entry.at}`} className="space-y-1 px-2.5 py-2">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-2xs text-muted-foreground">
                  <span className="font-mono text-faint-foreground tabular-nums">#{entry.position}</span>
                  {entry.heading !== undefined && (
                    <span
                      data-find=""
                      data-answer=""
                      className={cn(
                        "font-medium wrap-anywhere",
                        entry.isToolResult ? "font-mono text-muted-foreground" : "text-foreground/80",
                      )}
                    >
                      {entry.heading}
                    </span>
                  )}
                  <span className="font-mono text-faint-foreground tabular-nums">{entry.at}</span>
                </div>
                {entry.blocks.map((block) =>
                  block._tag === "Quoted" ? (
                    <Markdown
                      key={block.key}
                      text={block.text}
                      lineBreaks
                      externalOnly
                      isAnswer
                      wraps={within(wraps, `${entry.position}-${block.key}`)}
                      className="text-xs text-foreground/90"
                    />
                  ) : (
                    <p key={block.key} data-find="" data-answer="" className={cn(MONO, "text-muted-foreground")}>
                      {block.text}
                    </p>
                  ),
                )}
                {entry.rawBody !== undefined && (
                  <pre data-find="" data-answer="" className={cn(MONO, "max-h-40 overflow-auto text-muted-foreground")}>
                    {entry.rawBody}
                  </pre>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      {parsed.leftNote !== undefined && (
        <p data-find="" data-answer="" className="text-2xs text-muted-foreground">
          {parsed.leftNote}
        </p>
      )}
    </div>
  );
}

/** Structured views for `search_threads` and `read_thread`, falling back safely to plain text. */
export function ThreadSearchDetails({ content, wraps }: { readonly content: Call; readonly wraps: Toggles }) {
  if (content.result?.isError === true) {
    return <Problem content={content} />;
  }
  const output = answerOf(content);
  if (output === "") {
    return undefined;
  }
  return content.call.name === "read_thread" ? (
    <ReadThreadView content={content} wraps={wraps} />
  ) : (
    <SearchThreadsView content={content} />
  );
}
