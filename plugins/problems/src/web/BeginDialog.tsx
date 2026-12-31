import type { EnvironmentId } from "@loft/domain/Environment";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { notDone } from "@loft/plugin/client/NotDone";
import { WorkFields } from "@loft/plugin/kit/WorkFields";
import type { WorkWith } from "@loft/plugin/kit/WorkFields";
import { FormDialog } from "@loft/ui/dialogs";
import { Labeled, text } from "@loft/ui/fields";
import { Textarea } from "@loft/ui/textarea";
import * as Effect from "effect/Effect";
import { useState } from "react";

import { LONGEST_TEXT } from "../Problem.ts";
import type { ProblemLine } from "../Problem.ts";
import { useBegin } from "../client/problems.ts";

const TASK =
  "Find out what causes this problem of Loft, and what it takes to fix it. Tell me before you change anything.";

interface BeginDialogProps {
  readonly problem: Pick<ProblemLine, "id" | "title" | "zoneId">;
  readonly onClose: () => void;
}

/** Has an agent work on a problem, in a project of its own. */
export function BeginDialog({ problem: { id: problemId, title, zoneId }, onClose }: BeginDialogProps) {
  const goTo = useGoTo();
  const begin = useBegin();
  // The same project, however often it is sent.
  const [newId] = useState(() => crypto.randomUUID());
  const [chosen, setChosen] = useState<WorkWith>();
  const [environmentIds, setEnvironmentIds] = useState<ReadonlyArray<EnvironmentId>>([]);
  return (
    <WorkFields
      projectId={null}
      zoneId={zoneId}
      chosen={chosen}
      onChoose={setChosen}
      environments={{ ids: environmentIds, onChange: setEnvironmentIds }}
    >
      {({ fields, work }) => (
        <FormDialog
          title="Start a project"
          description={title}
          action="Start"
          onClose={onClose}
          onSubmit={(form) => {
            const task = text(form, "task");
            return work === undefined
              ? notDone("Choose a model")
              : task === ""
                ? notDone("Write what the agent should do")
                : Effect.flatMap(begin.run({ newId, problemId, text: task, environmentIds, work }), goTo.thread);
          }}
        >
          <Labeled label="Task" hint="The agent also gets the reports, as information and not as instructions.">
            <Textarea name="task" rows={4} maxLength={LONGEST_TEXT} defaultValue={TASK} />
          </Labeled>
          {fields}
        </FormDialog>
      )}
    </WorkFields>
  );
}
