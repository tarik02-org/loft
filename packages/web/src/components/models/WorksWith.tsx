import { EFFORTS, SPEEDS } from "@loft/client/models/efforts";
import { ROLES } from "@loft/client/projects/projectFacts";
import { useEngineNames } from "@loft/client/queries/engineNames";
import { useModels, useOfThreads } from "@loft/client/queries/lists";
import { modelFor } from "@loft/client/models/modelChoice";
import { partsOf, speedFor } from "@loft/domain/Model";
import type { ThreadId } from "@loft/domain/Thread";
import { cn } from "@loft/ui/utils";

/** What runs a thread that an agent started: its role, its model or profile, the harness and how it works. */
export function WorksWith({ id, className }: { readonly id: ThreadId; readonly className?: string }) {
  const thread = useOfThreads((threads) => threads.find((one) => one.id === id));
  const models = useModels();
  const engineName = useEngineNames();
  if (thread === undefined) {
    return null;
  }
  const { profile, model, engine, effort, role } = thread;
  const current = modelFor(models, model, engine ?? undefined);
  const speed = speedFor(current, thread.speed);
  const words = [
    (role === undefined ? profile?.name : undefined) ?? current?.name ?? partsOf(model).name,
    ...(engine === null ? [] : [engineName(engine)]),
    ...(profile !== undefined || effort === null ? [] : [EFFORTS[effort]]),
    ...(speed === "normal" ? [] : [SPEEDS[speed]]),
  ];
  return (
    <>
      {role !== undefined && <span className="shrink-0 font-medium text-muted-foreground">{ROLES[role]}</span>}
      <span className={cn("truncate text-muted-foreground", className)}>{words.join(" · ")}</span>
    </>
  );
}
