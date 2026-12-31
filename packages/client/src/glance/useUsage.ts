import type { Thread, Turn } from "@loft/domain/Thread";
import type { ThreadUsage } from "@loft/domain/Usage";

import type { useSettingsFor } from "#/queries/together.ts";
import { useThreadUsage } from "#/queries/usage.ts";
import { countedIn } from "#/thread/threadView.ts";

/** How full the context of an open thread is and what that has cost; nothing before the first answer. */
export function useUsage({
  thread: { id: threadId, model, profile, title },
  settings,
  turns,
  subagents,
}: {
  readonly thread: Thread;
  readonly settings: ReturnType<typeof useSettingsFor>;
  /** Nothing until they are read. */
  readonly turns: ReadonlyArray<Turn> | undefined;
  readonly subagents: ReadonlyArray<Thread>;
}): ThreadUsage | undefined {
  const usage = useThreadUsage(
    threadId,
    turns && [
      countedIn(turns),
      model,
      profile?.name ?? "",
      // A model was asked for it, beside the conversation.
      title,
      // What plugins do of a thread that rested is said there.
      JSON.stringify([[...settings.pluginOptions], [...settings.plugins]]),
      ...subagents.map(({ id, updatedAt }) => `${id} ${updatedAt}`),
    ],
  );
  return turns?.some(({ ordinal }) => ordinal > 0) === true ? usage : undefined;
}
