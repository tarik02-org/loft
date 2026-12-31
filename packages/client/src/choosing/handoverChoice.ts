import { AUTOMATIC } from "@loft/domain/Handover";
import type { HandoverPreview } from "@loft/domain/Handover";
import type * as Thread from "@loft/domain/Thread";
import type * as Schema from "effect/Schema";

import { awayName } from "#/models/handoverWays.ts";
import { usePluginInfos } from "#/plugins/plugins.ts";
import { useUpdateThread } from "#/queries/threads.ts";
import { takesLabel } from "#/timeline/handoverWords.ts";

const FAILED = { failed: "Couldn't change the handoff" };

/** In which ways an engine can get a conversation that it does not know, and which of them it is. */
export function useHandoverChoice(threadId: Thread.ThreadId, { options, way, said, missing }: HandoverPreview) {
  const update = useUpdateThread(threadId);
  const infos = usePluginInfos();
  const taken = options.find(({ id }) => id === way);
  return {
    /** The way that is taken; without it there is nothing to choose. */
    taken,
    /** One that was chosen, but whose plugin is off. */
    away: missing === null ? undefined : awayName(missing, infos),
    isBusy: update.isPending,
    select: {
      value: said === way ? way : AUTOMATIC,
      options: [
        [AUTOMATIC, `Default (${taken?.name ?? way})`],
        ...options.map((option) => [option.id, `${option.name} · ${takesLabel(option)}`] as const),
      ] as const,
      onChange: (next: string) => {
        update.mutate({ handover: next === AUTOMATIC ? null : { way: next } }, FAILED);
      },
    },
    /** What the way itself leaves open. */
    onOptions: (value: Schema.Json) => {
      update.mutate({ handover: { way, options: value } }, FAILED);
    },
  };
}
