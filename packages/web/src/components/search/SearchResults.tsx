import type { Snippet } from "@loft/domain/Search";
import type { Speaker } from "@loft/domain/Speaker";
import { byId } from "@loft/domain/projectTree";
import type { TextRange } from "@loft/utils/SearchWords";
import { carded } from "@loft/ui/carded";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Elapsed from "@loft/utils/Elapsed";
import { CircleCheckIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useTitleOf } from "@loft/client/queries/broughtThreads";
import { useProjectsToPick, useProjects, useRequests, useThreads, useWaits } from "@loft/client/queries/lists";
import { fullName, markOfThread, standingOf } from "@loft/client/projects/threadList";
import { Marker } from "#/components/sidebar/marks.tsx";
import { StateDot } from "@loft/ui/StateDot";
import { keyOfResult } from "@loft/client/search/targets";
import type { Result } from "@loft/client/search/search";
import { SPEAKERS } from "@loft/client/search/words";

const COLORS: Readonly<Record<Speaker, string>> = {
  person: "text-info-foreground",
  agent: "text-success-foreground",
  otherAgent: "text-success-foreground",
  automation: "text-muted-foreground",
  outside: "text-muted-foreground",
  tool: "text-muted-foreground",
  plugin: "text-muted-foreground",
};

/** A text with parts of it marked. It is always text: what was found may hold any HTML. */
function Marked({ text, marks }: { readonly text: string; readonly marks: ReadonlyArray<TextRange> }) {
  const parts: ReactNode[] = [];
  let from = 0;
  for (const { start, end } of marks) {
    parts.push(
      text.slice(from, start),
      <mark key={start} className="bg-transparent font-semibold text-foreground">
        {text.slice(start, end)}
      </mark>,
    );
    from = end;
  }
  return (
    <>
      {parts}
      {text.slice(from)}
    </>
  );
}

const SnippetLine = ({ who, snippet }: { readonly who: Speaker; readonly snippet: Snippet }) => (
  <span className="line-clamp-2 min-w-0 flex-1 text-xs leading-relaxed wrap-anywhere text-muted-foreground">
    <span className={COLORS[who]}>{SPEAKERS[who]}: </span>
    <bdi>
      <Marked {...snippet} />
    </bdi>
  </span>
);

function ThreadLine({
  result: { thread, found },
  words,
}: {
  readonly result: Result;
  readonly words: ReadonlyArray<string>;
}) {
  const threads = useThreads();
  const projects = useProjects();
  const now = useNow();
  const known = useProjectsToPick();
  const project = projects.find(({ id }) => id === thread.projectId);
  // A thread by itself is called as its project is.
  const inside = (project !== undefined && known.includes(project) ? project.id : project?.parentId) ?? null;
  const within = inside === null ? undefined : fullName(byId(projects), inside);
  const parent = useTitleOf(thread.parent?.threadId);
  const standing = standingOf(threads, useRequests(), useWaits());
  const awaited = standing.awaited[thread.id] ?? [];
  const sign = markOfThread(standing, thread, thread.parent === null);
  const mark = (text: string) => <Marked text={text} marks={SearchWords.placesInName(text, words)} />;
  return (
    <>
      {project?.settled === true ? (
        <CircleCheckIcon aria-label="Settled" className="-mx-0.5 size-3 shrink-0 text-icon-muted" />
      ) : thread.parent !== null ? (
        <span className="-mx-0.75 flex">
          <Marker mark={sign} awaited={awaited} />
        </span>
      ) : sign === "needsYou" || sign === "asks" || sign === "awaits" || sign === "failedRunning" ? (
        <span className="-mx-0.75 flex">
          <Marker mark={sign} awaited={awaited} />
        </span>
      ) : (
        <StateDot state={thread.state} />
      )}
      <span className="min-w-0 flex-1 truncate">{found.isNamed ? mark(thread.title) : thread.title}</span>
      {(parent ?? within) !== undefined && (
        <span className="max-w-40 truncate text-xs text-muted-foreground">
          {parent !== undefined ? `Subagent of ${parent}` : found.isNamed ? mark(within ?? "") : within}
        </span>
      )}
      <span className="text-xs tabular-nums text-muted-foreground">{Elapsed.since(thread.updatedAt, now)}</span>
    </>
  );
}

interface SearchResultsProps {
  /** Of a row, for the field that chooses among them. */
  readonly idOf: (key: string) => string;
  readonly results: ReadonlyArray<Result>;
  /** Of each row; for threads that are found by their titles, another one than for what was said in them. */
  readonly keyOf?: (result: Result) => string;
  /** Folded ones, to mark in titles. */
  readonly words: ReadonlyArray<string>;
  /** The key of the row that is chosen. */
  readonly highlighted: string | undefined;
  readonly onHighlight: (key: string) => void;
  readonly onOpen: (result: Result) => void;
}

/** What a search has found, by thread. Which one is chosen is known outside. */
export function SearchResults({
  idOf,
  results,
  keyOf = keyOfResult,
  words,
  highlighted,
  onHighlight,
  onOpen,
}: SearchResultsProps) {
  const now = useNow();
  return results.map((result, place) => {
    const { thread, found, hit } = result;
    const isLast = hit !== undefined && results[place + 1]?.thread !== thread;
    const key = keyOf(result);
    return (
      <div key={key} role="presentation">
        <button
          id={idOf(key)}
          type="button"
          role="option"
          tabIndex={-1}
          {...(hit === undefined ? carded("thread", thread.id) : {})}
          aria-selected={key === highlighted}
          className={cn(
            "flex w-full cursor-pointer gap-2.5 rounded-md px-2.5 text-start text-sm",
            hit === undefined
              ? "min-h-9 items-center py-1"
              : "items-baseline py-1 ps-7.5 max-md:min-h-11 max-md:items-center",
            key === highlighted && "bg-accent",
          )}
          onPointerMove={() => {
            onHighlight(key);
          }}
          onClick={() => {
            onOpen(result);
          }}
        >
          {hit === undefined ? (
            <ThreadLine result={result} words={words} />
          ) : (
            <>
              <SnippetLine who={hit.who} snippet={hit.snippet} />
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{Elapsed.since(hit.at, now)}</span>
            </>
          )}
        </button>
        {isLast && found.more > 0 && (
          <p className="py-1 ps-7.5 text-xs text-muted-foreground">{found.more} more in this thread</p>
        )}
      </div>
    );
  });
}
