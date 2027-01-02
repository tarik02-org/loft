import { showHidden } from "@loft/domain/hiddenText";
import { textIn } from "@loft/plugin/client/Calls";
import type { CallViewProps } from "@loft/plugin/web/Looks";
import { Badge } from "@loft/ui/badge";
import { within } from "@loft/ui/kept";
import type { Toggles } from "@loft/ui/kept";
import { later } from "@loft/ui/later";
import { Markdown } from "@loft/ui/Markdown";
import { cn } from "@loft/ui/utils";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Suspense } from "react";
import type { ComponentType } from "react";

import type { CheckState } from "../contract/Forge.ts";
import { CHECK_WORDS, readable, stateWord, VERDICT_WORDS } from "../client/words.ts";
import { IssueListed, IssueRead, PullListed, PullRead } from "../ToolAnswers.ts";
import type { Said } from "../ToolAnswers.ts";
import { Ago, CheckIcon, PageLink, StateIcon, lookOf } from "./presentation.tsx";

const GitDiff = later(() => import("@loft/ui/EditDiff").then((part) => part.GitDiff));

const decodePullList = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(PullListed)));
const decodePullRead = Schema.decodeUnknownOption(Schema.fromJsonString(PullRead));
const decodeIssueList = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(IssueListed)));
const decodeIssueRead = Schema.decodeUnknownOption(Schema.fromJsonString(IssueRead));
const isStringArray = Schema.is(Schema.Array(Schema.String));

const MONO =
  "font-mono text-(length:--font-size-code,var(--text-2xs)) leading-relaxed wrap-anywhere whitespace-pre-wrap select-text";

const RawFallback = ({ text }: { readonly text: string }) => (
  <pre
    data-find=""
    data-answer=""
    className={cn(MONO, "max-h-80 overflow-auto overscroll-y-contain text-muted-foreground")}
  >
    {showHidden(text)}
  </pre>
);

const ErrorLine = ({ text }: { readonly text: string }) => (
  <p data-find="" data-answer="" className={cn(MONO, "text-destructive")}>
    {showHidden(text)}
  </p>
);

const LIST_NOTE = /\n(\[Only the first \d+ are here:[^\]]+\])$/;

/** Splits an optional trailing `[Only the first N are here: ...]` footer before JSON decoding. */
function splitListNote(answer: string): { readonly json: string; readonly note?: string } {
  const matched = LIST_NOTE.exec(answer);
  if (matched === null) {
    return { json: answer };
  }
  const note = matched[1]?.slice(1, -1);
  return { json: answer.slice(0, matched.index), ...(note === undefined ? {} : { note }) };
}

const parsedTime = (iso: string): number | undefined => {
  const value = Date.parse(iso);
  return Number.isNaN(value) ? undefined : value;
};

const DIFF_FOOTER = /^\[(?:There was no room for|Only the first|Left out as) .+\]$/;
/** What stands for the lines of a file that are not there. Those of a patch never begin so. */
const OMITTED_PATCH = /^\(.+\)$/;

type DiffSegment =
  | { readonly _tag: "Patch"; readonly key: string; readonly text: string }
  | {
      readonly _tag: "Omitted";
      readonly key: string;
      readonly path: string;
      readonly prevPath?: string;
      readonly note: string;
    };

/** Separates trailing notes and binary/omitted file notices from unified diff sections. */
function splitDiff(answer: string): {
  readonly segments: ReadonlyArray<DiffSegment>;
  readonly notes: ReadonlyArray<string>;
} {
  const lines = answer.replace(/\n$/, "").split("\n");
  const notes: Array<string> = [];
  while (lines.length > 0 && DIFF_FOOTER.test(lines.at(-1) ?? "")) {
    const line = lines.pop();
    if (line !== undefined) {
      notes.unshift(line.slice(1, -1));
    }
  }
  const sections: Array<Array<string>> = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const next = lines[i + 1] ?? "";
    if (line.startsWith("--- ") && next.startsWith("+++ ")) {
      sections.push([line]);
    } else {
      const current = sections.at(-1);
      if (current === undefined) {
        sections.push([line]);
      } else {
        current.push(line);
      }
    }
  }
  const segments: Array<DiffSegment> = [];
  const seen = new Map<string, number>();
  const keyFor = (base: string) => {
    const nth = seen.get(base) ?? 0;
    seen.set(base, nth + 1);
    return nth === 0 ? base : `${base}#${nth}`;
  };
  const pending: Array<string> = [];
  const flush = () => {
    if (pending.length > 0) {
      const text = pending.join("\n");
      segments.push({ _tag: "Patch", key: keyFor(`patch:${text.slice(0, 48)}`), text });
      pending.length = 0;
    }
  };
  for (const section of sections) {
    if (section.length === 3 && OMITTED_PATCH.test(section[2] ?? "")) {
      flush();
      const oldPath = (section[0] ?? "").slice(4);
      const newPath = (section[1] ?? "").slice(4);
      const path = newPath === "/dev/null" ? oldPath : newPath;
      const prevPath = oldPath !== "/dev/null" && oldPath !== path ? oldPath : undefined;
      segments.push({
        _tag: "Omitted",
        key: keyFor(`omitted:${path}`),
        path,
        ...(prevPath === undefined ? {} : { prevPath }),
        note: (section[2] ?? "").slice(1, -1),
      });
    } else {
      pending.push(section.join("\n"));
    }
  }
  flush();
  return { segments, notes };
}

function PullDiffView({ call, answer, isDone, isError, isCleaned }: CallViewProps) {
  if (isCleaned) {
    return null;
  }
  if (isError) {
    return <ErrorLine text={answer} />;
  }
  const filesArg = call.arguments["files"];
  const files = isStringArray(filesArg) ? filesArg.filter((path) => path !== "") : [];
  if (answer.trim() === "") {
    if (!isDone) {
      return files.length === 0 ? null : (
        <div className="my-1">
          <FilterChips chips={files} />
        </div>
      );
    }
    return (
      <div className="my-1 space-y-1.5 text-xs select-text">
        <FilterChips chips={files} />
        <p data-find="" data-answer="" className="text-muted-foreground">
          {files.length > 0 ? "No matching files." : "No file changes."}
        </p>
      </div>
    );
  }
  const { segments, notes } = splitDiff(answer);
  if (segments.length === 0 && notes.length === 0) {
    return <RawFallback text={answer} />;
  }
  return (
    <div className={cn(MONO, "my-1 max-h-96 space-y-2 overflow-auto overscroll-y-contain")}>
      <FilterChips chips={files} />
      {segments.map((segment) =>
        segment._tag === "Omitted" ? (
          <div
            key={segment.key}
            data-find=""
            data-answer=""
            className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 rounded-md border border-border/70 bg-muted/45 px-2.5 py-1.5"
          >
            <span className="wrap-anywhere text-foreground/90">
              {segment.prevPath === undefined ? segment.path : `${segment.prevPath} → ${segment.path}`}
            </span>
            <span className="text-muted-foreground">{segment.note}</span>
          </div>
        ) : (
          <Suspense key={segment.key}>
            <GitDiff text={segment.text} fallback={<RawFallback text={segment.text} />} />
          </Suspense>
        ),
      )}
      {notes.map((note) => (
        <p key={note} data-find="" data-answer="" className="font-sans text-2xs text-muted-foreground">
          {note}
        </p>
      ))}
    </div>
  );
}

function FilterChips({ chips }: { readonly chips: ReadonlyArray<string> }) {
  if (chips.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-wrap gap-1">
      {chips.map((chip) => (
        <Badge
          key={chip}
          data-find=""
          variant="secondary"
          size="sm"
          className="h-auto max-w-full py-0.5 wrap-anywhere whitespace-normal sm:h-auto"
        >
          {chip}
        </Badge>
      ))}
    </div>
  );
}

function PullListView({ call, answer, isError, isCleaned }: CallViewProps) {
  if (isCleaned || answer === "") {
    return null;
  }
  if (isError) {
    return <ErrorLine text={answer} />;
  }
  const { json, note } = splitListNote(answer);
  const decoded = decodePullList(json);
  if (Option.isNone(decoded)) {
    return <RawFallback text={answer} />;
  }
  const items = decoded.value;
  const state = textIn(call, "state");
  const chips = [
    ...(state !== undefined && state !== "open" ? [state] : []),
    ...(call.arguments["isMine"] === true ? ["Mine"] : []),
    ...(call.arguments["awaitsMe"] === true ? ["Awaits review"] : []),
  ];
  return (
    <div className="my-1 max-h-80 space-y-1.5 overflow-auto overscroll-y-contain text-xs select-text">
      <FilterChips chips={chips} />
      {items.length === 0 ? (
        <p data-find="" data-answer="" className="text-muted-foreground">
          No pull requests.
        </p>
      ) : (
        <ul className="divide-y divide-border/60 overflow-hidden rounded-md border border-border/70 bg-muted/45">
          {items.map((item) => {
            const look = lookOf({ kind: "pull" }, item.state);
            const at = parsedTime(item.updated);
            return (
              <li key={item.pull} className="space-y-1 px-2.5 py-2">
                <div className="flex min-w-0 items-start gap-2">
                  <StateIcon look={look} className="mt-0.5 size-3.5" />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span data-find="" data-answer="" className="font-medium wrap-anywhere text-foreground/95">
                        {showHidden(item.title)}
                      </span>
                      <span
                        data-find=""
                        data-answer=""
                        className="font-mono text-2xs wrap-anywhere text-muted-foreground"
                      >
                        {item.pull}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-muted-foreground">
                      <Badge
                        data-find=""
                        data-answer=""
                        variant="secondary"
                        size="sm"
                        className="h-auto py-0 sm:h-auto"
                      >
                        {look.label}
                      </Badge>
                      {item.by !== null && (
                        <span data-find="" data-answer="" className="wrap-anywhere">
                          {item.by}
                        </span>
                      )}
                      <span
                        data-find=""
                        data-answer=""
                        className="max-w-full font-mono wrap-anywhere text-faint-foreground"
                      >
                        {item.head} → {item.base}
                      </span>
                      {at !== undefined && <Ago at={at} />}
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {note !== undefined && (
        <p data-find="" data-answer="" className="text-2xs text-muted-foreground">
          {note}
        </p>
      )}
    </div>
  );
}

function IssueListView({ call, answer, isError, isCleaned }: CallViewProps) {
  if (isCleaned || answer === "") {
    return null;
  }
  if (isError) {
    return <ErrorLine text={answer} />;
  }
  const { json, note } = splitListNote(answer);
  const decoded = decodeIssueList(json);
  if (Option.isNone(decoded)) {
    return <RawFallback text={answer} />;
  }
  const items = decoded.value;
  const state = textIn(call, "state") === "closed" ? "closed" : "open";
  const chips = [...(state === "closed" ? ["closed"] : []), ...(call.arguments["isMine"] === true ? ["Mine"] : [])];
  return (
    <div className="my-1 max-h-80 space-y-1.5 overflow-auto overscroll-y-contain text-xs select-text">
      <FilterChips chips={chips} />
      {items.length === 0 ? (
        <p data-find="" data-answer="" className="text-muted-foreground">
          No issues.
        </p>
      ) : (
        <ul className="divide-y divide-border/60 overflow-hidden rounded-md border border-border/70 bg-muted/45">
          {items.map((item) => {
            const look = lookOf({ kind: "issue" }, state);
            const at = parsedTime(item.updated);
            return (
              <li key={item.issue} className="space-y-1 px-2.5 py-2">
                <div className="flex min-w-0 items-start gap-2">
                  <StateIcon look={look} className="mt-0.5 size-3.5" />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span data-find="" data-answer="" className="font-medium wrap-anywhere text-foreground/95">
                        {showHidden(item.title)}
                      </span>
                      <span
                        data-find=""
                        data-answer=""
                        className="font-mono text-2xs wrap-anywhere text-muted-foreground"
                      >
                        {item.issue}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-2xs text-muted-foreground">
                      <Badge
                        data-find=""
                        data-answer=""
                        variant="secondary"
                        size="sm"
                        className="h-auto py-0 sm:h-auto"
                      >
                        {item.status ?? stateWord({ kind: "issue" }, state)}
                      </Badge>
                      {item.type !== undefined && (
                        <Badge variant="outline" size="sm" className="h-auto py-0 sm:h-auto">
                          {item.type}
                        </Badge>
                      )}
                      {item.priority !== undefined && (
                        <Badge variant="outline" size="sm" className="h-auto py-0 sm:h-auto">
                          {item.priority}
                        </Badge>
                      )}
                      {item.labels.map((label) => (
                        <Badge
                          key={label}
                          data-find=""
                          data-answer=""
                          variant="secondary"
                          size="sm"
                          className="h-auto max-w-full py-0 wrap-anywhere whitespace-normal sm:h-auto"
                        >
                          {label}
                        </Badge>
                      ))}
                      {item.by !== null && (
                        <span data-find="" data-answer="" className="wrap-anywhere">
                          {item.by}
                        </span>
                      )}
                      {at !== undefined && <Ago at={at} />}
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {note !== undefined && (
        <p data-find="" data-answer="" className="text-2xs text-muted-foreground">
          {note}
        </p>
      )}
    </div>
  );
}

const REVIEW_WORDS: Readonly<Record<NonNullable<Said["review"]>, string>> = {
  approved: VERDICT_WORDS.approved,
  changesRequested: VERDICT_WORDS.changesRequested,
  commented: VERDICT_WORDS.commented,
  dismissed: "Dismissed",
};

const REVIEWED_WORDS: Readonly<Record<NonNullable<PullRead["review"]>, string>> = {
  approved: VERDICT_WORDS.approved,
  changesRequested: VERDICT_WORDS.changesRequested,
  required: "Review required",
};

function keyedComments(comments: Said["comments"]) {
  const seen = new Map<string, number>();
  return comments.map((comment) => {
    const base = `${comment.by}:${comment.at}:${comment.text.slice(0, 24)}`;
    const nth = seen.get(base) ?? 0;
    seen.set(base, nth + 1);
    return { key: nth === 0 ? base : `${base}#${nth}`, comment };
  });
}

function ConversationList({
  conversation,
  areThereMore,
  wraps,
}: {
  readonly conversation: ReadonlyArray<Said>;
  readonly areThereMore?: true | undefined;
  readonly wraps: Toggles;
}) {
  if (conversation.length === 0 && areThereMore !== true) {
    return null;
  }
  const seenThreads = new Map<string, number>();
  const threads = conversation.map((thread) => {
    const base =
      thread.discussion ?? `${thread.file ?? ""}:${thread.comments[0]?.at ?? ""}:${thread.comments[0]?.by ?? ""}`;
    const nth = seenThreads.get(base) ?? 0;
    seenThreads.set(base, nth + 1);
    return { key: nth === 0 ? base : `${base}#${nth}`, thread };
  });
  return (
    <div className="space-y-1.5 border-t border-border/60 px-3 py-2">
      <p className="text-2xs font-medium text-muted-foreground">Conversation ({conversation.length})</p>
      <ul className="space-y-2">
        {threads.map(({ key: threadKey, thread }) => {
          const comments = keyedComments(thread.comments);
          return (
            <li key={threadKey} className="space-y-1.5 rounded-sm border border-border/60 bg-background/50 px-2.5 py-2">
              {(thread.file !== undefined || thread.review !== undefined || thread.isResolved === true) && (
                <div className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
                  {thread.file !== undefined && (
                    <span data-find="" data-answer="" className="font-mono wrap-anywhere">
                      {thread.file}
                      {thread.line !== undefined && thread.line !== null ? `:${thread.line}` : ""}
                    </span>
                  )}
                  {thread.review !== undefined && (
                    <Badge variant="secondary" size="sm" className="h-auto py-0 sm:h-auto">
                      {REVIEW_WORDS[thread.review]}
                    </Badge>
                  )}
                  {thread.isResolved === true && (
                    <Badge variant="outline" size="sm" className="h-auto py-0 sm:h-auto">
                      Resolved
                    </Badge>
                  )}
                </div>
              )}
              {comments.map(({ key: commentKey, comment }) => {
                const at = parsedTime(comment.at);
                const body = readable(comment.text);
                return (
                  <div
                    key={commentKey}
                    className={cn("space-y-0.5", comment !== thread.comments[0] && "border-t border-border/40 pt-1.5")}
                  >
                    <div className="flex flex-wrap items-baseline gap-x-2 text-2xs text-muted-foreground">
                      <span data-find="" data-answer="" className="font-medium text-foreground/80">
                        {comment.by}
                      </span>
                      {at !== undefined && <Ago at={at} />}
                    </div>
                    {body !== "" && (
                      <Markdown
                        text={body}
                        lineBreaks
                        externalOnly
                        isAnswer
                        wraps={within(wraps, `c-${threadKey}-${commentKey}`)}
                        className="text-xs text-foreground/90"
                      />
                    )}
                  </div>
                );
              })}
            </li>
          );
        })}
      </ul>
      {areThereMore === true && <p className="text-2xs text-muted-foreground">More comments on the page.</p>}
    </div>
  );
}

const CHECK_ORDER: ReadonlyArray<CheckState> = [
  "failure",
  "waiting",
  "pending",
  "cancelled",
  "success",
  "neutral",
  "skipped",
];
const ATTENTION_STATES: ReadonlySet<CheckState> = new Set(["failure", "waiting", "pending", "cancelled"]);
const CHECK_VARIANT: Readonly<Record<CheckState, "error" | "warning" | "secondary" | "outline">> = {
  failure: "error",
  waiting: "warning",
  pending: "outline",
  cancelled: "outline",
  success: "secondary",
  neutral: "outline",
  skipped: "outline",
};

function ChecksStrip({ checks }: { readonly checks: PullRead["checks"] }) {
  if (checks.length === 0) {
    return null;
  }
  const counts = new Map<CheckState, number>();
  for (const { state } of checks) {
    counts.set(state, (counts.get(state) ?? 0) + 1);
  }
  const list = checks.length <= 5 ? checks : checks.filter(({ state }) => ATTENTION_STATES.has(state));
  return (
    <div className="space-y-1.5 border-t border-border/60 px-3 py-2">
      <div className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
        <span className="font-medium">Checks</span>
        {CHECK_ORDER.flatMap((state) => {
          const count = counts.get(state) ?? 0;
          return count === 0
            ? []
            : [
                <Badge
                  key={state}
                  data-find=""
                  data-answer=""
                  variant={CHECK_VARIANT[state]}
                  size="sm"
                  className="h-auto py-0 sm:h-auto"
                >
                  {count} {CHECK_WORDS[state]}
                </Badge>,
              ];
        })}
      </div>
      {list.length > 0 && (
        <ul className="flex flex-wrap gap-x-3 gap-y-1">
          {list.map((check) => (
            <li
              key={check.check ?? check.name}
              data-find=""
              data-answer=""
              className="flex min-w-0 items-center gap-1 text-2xs text-foreground/85"
            >
              <CheckIcon state={check.state} />
              <span className="wrap-anywhere">{check.name}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PullReadView({ answer, isError, isCleaned, wraps }: CallViewProps) {
  if (isCleaned || answer === "") {
    return null;
  }
  if (isError) {
    return <ErrorLine text={answer} />;
  }
  const decoded = decodePullRead(answer);
  if (Option.isNone(decoded)) {
    return <RawFallback text={answer} />;
  }
  const pull = decoded.value;
  const look = lookOf({ kind: "pull" }, pull.state);
  const body = readable(pull.text);
  return (
    <article className="my-1 max-h-96 overflow-auto overscroll-y-contain rounded-md border border-border/70 bg-muted/45 text-xs select-text">
      <header className="space-y-1.5 px-3 py-2">
        <div className="flex min-w-0 items-start gap-2">
          <StateIcon look={look} className="mt-0.5 size-4" />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <PageLink url={pull.url} className="font-medium wrap-anywhere text-foreground hover:underline">
                <span data-find="" data-answer="">
                  {showHidden(pull.title)}
                </span>
              </PageLink>
              <span data-find="" data-answer="" className="font-mono text-2xs wrap-anywhere text-muted-foreground">
                {pull.pull}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
              <Badge data-find="" data-answer="" variant="secondary" size="sm" className="h-auto py-0 sm:h-auto">
                {look.label}
              </Badge>
              {pull.review !== null && (
                <Badge data-find="" data-answer="" variant="outline" size="sm" className="h-auto py-0 sm:h-auto">
                  {REVIEWED_WORDS[pull.review]}
                </Badge>
              )}
              {pull.merging === "conflicts" && (
                <Badge variant="error" size="sm" className="h-auto py-0 sm:h-auto">
                  Conflicts
                </Badge>
              )}
              {pull.by !== null && (
                <span data-find="" data-answer="" className="wrap-anywhere">
                  by {pull.by}
                </span>
              )}
              <span data-find="" data-answer="" className="font-mono wrap-anywhere text-faint-foreground">
                {pull.head} → {pull.base}
              </span>
            </div>
            {pull.labels.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {pull.labels.map((label) => (
                  <Badge
                    key={label}
                    data-find=""
                    data-answer=""
                    variant="secondary"
                    size="sm"
                    className="h-auto max-w-full py-0 wrap-anywhere whitespace-normal sm:h-auto"
                  >
                    {label}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        </div>
      </header>
      {body !== "" && (
        <div className="border-t border-border/60 px-3 py-2">
          <Markdown text={body} lineBreaks externalOnly isAnswer wraps={within(wraps, "body")} className="text-xs" />
        </div>
      )}
      <ChecksStrip checks={pull.checks} />
      <ConversationList conversation={pull.conversation} areThereMore={pull.areThereMoreComments} wraps={wraps} />
    </article>
  );
}

function IssueReadView({ answer, isError, isCleaned, wraps }: CallViewProps) {
  if (isCleaned || answer === "") {
    return null;
  }
  if (isError) {
    return <ErrorLine text={answer} />;
  }
  const decoded = decodeIssueRead(answer);
  if (Option.isNone(decoded)) {
    return <RawFallback text={answer} />;
  }
  const issue = decoded.value;
  const look = lookOf({ kind: "issue" }, issue.state);
  const body = readable(issue.text);
  return (
    <article className="my-1 max-h-96 overflow-auto overscroll-y-contain rounded-md border border-border/70 bg-muted/45 text-xs select-text">
      <header className="space-y-1.5 px-3 py-2">
        <div className="flex min-w-0 items-start gap-2">
          <StateIcon look={look} className="mt-0.5 size-4" />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <PageLink url={issue.url} className="font-medium wrap-anywhere text-foreground hover:underline">
                <span data-find="" data-answer="">
                  {showHidden(issue.title)}
                </span>
              </PageLink>
              <span data-find="" data-answer="" className="font-mono text-2xs wrap-anywhere text-muted-foreground">
                {issue.issue}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
              <Badge data-find="" data-answer="" variant="secondary" size="sm" className="h-auto py-0 sm:h-auto">
                {issue.status ?? look.label}
              </Badge>
              {issue.type !== undefined && (
                <Badge variant="outline" size="sm" className="h-auto py-0 sm:h-auto">
                  {issue.type}
                </Badge>
              )}
              {issue.priority !== undefined && (
                <Badge variant="outline" size="sm" className="h-auto py-0 sm:h-auto">
                  {issue.priority}
                </Badge>
              )}
              {issue.by !== null && (
                <span data-find="" data-answer="" className="wrap-anywhere">
                  by {issue.by}
                </span>
              )}
              {issue.assigned.length > 0 && (
                <span data-find="" data-answer="" className="wrap-anywhere">
                  assigned: {issue.assigned.join(", ")}
                </span>
              )}
            </div>
            {issue.labels.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {issue.labels.map((label) => (
                  <Badge
                    key={label}
                    data-find=""
                    data-answer=""
                    variant="secondary"
                    size="sm"
                    className="h-auto max-w-full py-0 wrap-anywhere whitespace-normal sm:h-auto"
                  >
                    {label}
                  </Badge>
                ))}
              </div>
            )}
            {issue.parent !== undefined && (
              <p data-find="" data-answer="" className="text-2xs text-muted-foreground wrap-anywhere">
                Parent: <span className="font-mono">{issue.parent.issue}</span> {issue.parent.title}
              </p>
            )}
          </div>
        </div>
      </header>
      {body !== "" && (
        <div className="border-t border-border/60 px-3 py-2">
          <Markdown text={body} lineBreaks externalOnly isAnswer wraps={within(wraps, "body")} className="text-xs" />
        </div>
      )}
      <ConversationList conversation={issue.conversation} areThereMore={issue.areThereMoreComments} wraps={wraps} />
    </article>
  );
}

/** Structured timeline views for pull request and issue tools. */
export const CODING_CALL_VIEWS: Readonly<Record<string, ComponentType<CallViewProps>>> = {
  pulls__read_diff: PullDiffView,
  pulls__list: PullListView,
  pulls__read: PullReadView,
  issues__list: IssueListView,
  issues__search: IssueListView,
  issues__read: IssueReadView,
};
