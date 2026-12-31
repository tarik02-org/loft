import type { ThreadId } from "@loft/domain/Thread";
import { useBringThreads, useThreads } from "@loft/plugin/client/known";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { useStart } from "@loft/plugin/client/start";
import { Tip } from "@loft/ui/Tip";
import { OPENS } from "@loft/ui/opens";
import { useNow } from "@loft/ui/useNow";
import * as Elapsed from "@loft/utils/Elapsed";
import { BellRingIcon } from "lucide-react";

import { useLinksTo, useSpeakers } from "../client/coding.ts";
import type { ItemRef } from "../contract/Forge.ts";
import { Fact } from "./Facts.tsx";

const MOST = 8;

/** The threads that are about it, and then those that spoke of it. What a subagent said is its parent's. */
export function Speakers({ of }: { readonly of: ItemRef }) {
  const threads = useThreads();
  const goTo = useGoTo();
  const start = useStart();
  const links = useLinksTo(of);
  const speakers = useSpeakers(of);
  const now = useNow();
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  const spoke = [...links, ...speakers].map(({ threadId }) => threadId);
  useBringThreads([...spoke, ...spoke.map((id) => byId.get(id)?.parent?.threadId)]);
  const spokeAt = new Map<ThreadId, number>();
  for (const { threadId, at } of speakers) {
    const id = byId.get(threadId)?.parent?.threadId ?? threadId;
    spokeAt.set(id, Math.max(at, spokeAt.get(id) ?? 0));
  }
  const ids = [...new Set([...links.map(({ threadId }) => threadId), ...spokeAt.keys()])];
  const shown = ids.flatMap((id) => byId.get(id) ?? []);
  if (shown.length === 0) {
    return null;
  }
  return (
    <Fact label="Threads">
      {shown.slice(0, MOST).map(({ id, title }) => {
        const link = links.find(({ threadId }) => threadId === id);
        const at = spokeAt.get(id);
        const says = [
          title,
          link === undefined ? "Mentioned it" : "Linked to it",
          at === undefined ? "" : `Last ${Elapsed.ago(at, now)}`,
        ];
        return (
          <Tip key={id} says={says.filter((line) => line !== "").join("\n")}>
            <button
              {...OPENS}
              type="button"
              className="inline-flex h-5 max-w-48 min-w-0 cursor-pointer items-center gap-1 rounded-md border border-border/60 px-1.5 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => {
                start(goTo.thread(id));
              }}
            >
              <span className="truncate">{title}</span>
              {link?.isWatched === true && (
                <BellRingIcon aria-label="Woken by it" className="size-3 shrink-0 text-muted-foreground" />
              )}
            </button>
          </Tip>
        );
      })}
      {shown.length > MOST && <span className="text-muted-foreground">and {shown.length - MOST} more</span>}
    </Fact>
  );
}
