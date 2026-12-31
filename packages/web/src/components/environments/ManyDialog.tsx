import {
  isMadeAnew,
  isThere,
  lossesOf,
  makesSense,
  MANY_NAMES,
  meaningOf,
  projectsAtWork,
  sandboxesText,
} from "@loft/client/equipment/manySandboxes";
import type { Chosen, ManyTo } from "@loft/client/equipment/manySandboxes";
import { useProjects, useTemplates, useThreads, useWaits } from "@loft/client/queries/lists";
import { useChangeMany } from "@loft/client/queries/machines";
import type { EnvironmentId } from "@loft/domain/Environment";
import { FormDialog } from "@loft/ui/dialogs";
import { Note } from "@loft/ui/notes";
import * as Effect from "effect/Effect";
import { useState } from "react";

import { useSandboxes } from "#/components/environments/useSandboxes.ts";

const TITLES: Readonly<Record<ManyTo, (them: string) => string>> = {
  archived: (them) => `Archive ${them}?`,
  cold: (them) => `Put ${them} to sleep?`,
  kept: (them) => `Keep ${them} for good?`,
  released: (them) => `No longer keep ${them}?`,
  renewed: (them) => `Update ${them} to the template?`,
  deleted: (them) => `Delete ${them}?`,
};

interface ManyDialogProps {
  readonly to: ManyTo;
  readonly ids: ReadonlySet<EnvironmentId>;
  readonly onDone: () => void;
  readonly onClose: () => void;
}

/** Says of many sandboxes what is about to be lost, as it is now, and has the server do it. */
export function ManyDialog({ to, ids, onDone, onClose }: ManyDialogProps) {
  const templates = useTemplates();
  const atWork = projectsAtWork(useProjects(), useThreads(), useWaits());
  const change = useChangeMany();
  const now = useSandboxes()
    .filter(({ environment }) => ids.has(environment.id))
    .filter(isThere)
    .filter((one) => makesSense(to, one));
  // Once they are on their way, it makes no sense for them any more, and the dialog is still there.
  const [sent, setSent] = useState<ReadonlyArray<Chosen>>();
  const sandboxes = sent ?? now;
  const losses = lossesOf(to, sandboxes, { atWork, templates });
  const anew = to === "renewed" ? sandboxes.filter((one) => isMadeAnew(one, templates)) : [];
  const ask = (some: ReadonlyArray<Chosen>, may?: "restart" | "anew") =>
    some.length === 0
      ? Effect.void
      : change.run({
          environmentIds: some.map(({ environment }) => environment.id),
          to,
          ...(may === undefined ? {} : { may }),
        });
  return (
    <FormDialog
      title={TITLES[to](sandboxesText(sandboxes.length))}
      description={
        sandboxes.length === 0 ? "They changed meanwhile, so there is nothing to do." : meaningOf(to, sandboxes)
      }
      action={sandboxes.length === 0 ? null : MANY_NAMES[to]}
      isDestructive={to === "deleted" || anew.length > 0}
      onClose={onClose}
      onSubmit={() => {
        setSent(now);
        return (
          to === "renewed"
            ? Effect.andThen(
                ask(
                  now.filter((one) => !anew.includes(one)),
                  "restart",
                ),
                ask(anew, "anew"),
              )
            : ask(now)
        ).pipe(
          Effect.tap(() => Effect.sync(onDone)),
          Effect.tapError(() =>
            Effect.sync(() => {
              setSent(undefined);
            }),
          ),
        );
      }}
    >
      {losses.map(({ says, of }) => (
        <Note key={says} tone="warning">
          <p className="font-medium">
            {says} <span className="font-normal text-muted-foreground tabular-nums">{of.length}</span>
          </p>
          <ul className="mt-0.5">
            {of.map(({ id, name, detail }) => (
              <li key={id}>
                {name}
                {detail !== "" && <span className="text-muted-foreground"> · {detail}</span>}
              </li>
            ))}
          </ul>
        </Note>
      ))}
    </FormDialog>
  );
}
