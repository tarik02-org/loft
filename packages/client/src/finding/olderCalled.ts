import { AT_HAND } from "@loft/domain/Thread";
import type { Thread } from "@loft/domain/Thread";
import { MAX_WORDS } from "@loft/domain/Search";

import { useBringThreads } from "#/queries/broughtThreads.ts";
import { useOlder, useProjects, useThreads } from "#/queries/lists.ts";
import { useFound } from "#/queries/search.ts";
import { findTitles } from "#/search/search.ts";

interface Called {
  /** The best first. */
  readonly threads: ReadonlyArray<Thread>;
  /** Whether more may come. */
  readonly isAsked: boolean;
}

/**
 * Threads in which nothing has happened for long, by what they are called. The list has few of them, so the server is
 * asked too: for `settled`, the words of `query` once somebody pauses. They stand after all others, so that nothing moves
 * as they come.
 */
export function useOlderCalled(query: string, settled: string, now: number): Called {
  const words = query.trim();
  const threads = useThreads();
  const projects = useProjects();
  const isWorthIt = useOlder().length > 0 && words !== "";
  const asked = isWorthIt ? settled.trim().slice(0, MAX_WORDS) : "";
  const { data, isLoading, isPlaceholderData } = useFound({ words: asked });
  const named = asked === "" ? [] : (data?.threads ?? []).filter(({ isNamed }) => isNamed);
  const isBringing = useBringThreads(named.map(({ threadId }) => threadId));
  return {
    threads: findTitles(
      projects,
      threads.filter(({ parent, updatedAt }) => parent === null && now - updatedAt > AT_HAND),
      words,
    ),
    isAsked: isWorthIt && (words !== settled.trim() || isLoading || isPlaceholderData || isBringing),
  };
}
