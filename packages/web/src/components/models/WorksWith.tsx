import { EFFORTS } from "@loft/client/models/efforts";
import { useEngineNames } from "@loft/client/queries/engineNames";
import { useModels, useOfThreads } from "@loft/client/queries/lists";
import { partsOf } from "@loft/domain/Model";
import type { ThreadId } from "@loft/domain/Thread";
import { cn } from "@loft/ui/utils";

/** What runs a thread that an agent started: its model or profile, the agent, and the effort where one was chosen. */
export function WorksWith({ id, className }: { readonly id: ThreadId; readonly className?: string }) {
  const thread = useOfThreads((threads) => threads.find((one) => one.id === id));
  const models = useModels();
  const engineName = useEngineNames();
  if (thread === undefined) {
    return null;
  }
  const { profile, model, engine, effort } = thread;
  const words = [
    profile?.name ?? models.find((one) => one.id === model)?.name ?? partsOf(model).name,
    ...(engine === null ? [] : [engineName(engine)]),
    ...(profile !== undefined || effort === null ? [] : [EFFORTS[effort]]),
  ];
  return <span className={cn("truncate text-muted-foreground", className)}>{words.join(" · ")}</span>;
}
