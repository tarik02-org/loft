import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { notDone } from "@loft/plugin/client/NotDone";
import { useProjects, useZoneForNew } from "@loft/plugin/client/known";
import { FormDraft } from "@loft/plugin/kit/FormDraft";
import type { KeptForm } from "@loft/plugin/kit/FormDraft";
import { MessageField, ProjectField, WorkFields } from "@loft/plugin/kit/WorkFields";
import { FormDialog } from "@loft/ui/dialogs";
import { Field, FieldGroup, text } from "@loft/ui/fields";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useState } from "react";

import { AUTOMATION } from "../Automation.ts";
import type { Automation } from "../Automation.ts";
import { useSaveAutomation } from "../client/automation.ts";
import { ChosenDestination, useDestination } from "./useDestination.tsx";
import { ChosenTrigger, useTriggerFields } from "./useTriggerFields.tsx";

export interface AutomationDialogProps {
  /** Without one, a new automation. */
  readonly automation?: Automation;
  /** The project a new one belongs to; without it, that is chosen in the dialog. */
  readonly projectId?: ProjectId;
  /** What a new one begins with. */
  readonly begins?: { readonly title: string; readonly prompt: string };
  /** The thread it is made from, which it may go on in. */
  readonly threadId?: ThreadId | undefined;
  /** An option of a plugin that says the model, before the setting for all new threads. */
  readonly option?: string | undefined;
  /** What a new one is kept by until it is saved: one that was begun before, or another without it. */
  readonly draftId?: string;
  readonly onClose: () => void;
}

export const DRAFT = `${AUTOMATION}/automation`;
const Chosen = Schema.Struct({ trigger: ChosenTrigger, destination: ChosenDestination });
const decodeChosen = Schema.decodeUnknownOption(Chosen);
const encodeChosen = Schema.encodeSync(Chosen);

export function AutomationDialog({ draftId, ...props }: AutomationDialogProps) {
  const [id] = useState(() => draftId ?? crypto.randomUUID());
  return (
    <FormDraft kind={DRAFT} id={props.automation === undefined ? id : undefined}>
      {(kept) => <AutomationForm {...props} kept={kept} />}
    </FormDraft>
  );
}

interface AutomationFormProps extends Omit<AutomationDialogProps, "draftId"> {
  readonly kept: KeptForm | undefined;
}

function AutomationForm({
  automation,
  projectId: given,
  begins,
  kept,
  option,
  threadId,
  onClose,
}: AutomationFormProps) {
  const projects = useProjects();
  const before = Option.getOrUndefined(decodeChosen(kept?.chosen));
  const typed = kept?.fields ?? {};
  const at = projects.find(({ id }) => id === kept?.at)?.id;
  const zoneForNew = useZoneForNew();
  const save = useSaveAutomation();
  const [projectId, setProjectId] = useState<ProjectId | null>(automation?.projectId ?? at ?? given ?? null);
  const trigger = useTriggerFields({ automation, before: before?.trigger, typed, projectId });
  const { chosen, work, destinationWith, fieldsWith } = useDestination({
    before: before?.destination,
    destination: automation?.destination,
    projectId,
    threadId,
  });

  return (
    <WorkFields {...work} option={option}>
      {(known) => (
        <FormDialog
          title={automation?.title ?? "New automation"}
          onClose={onClose}
          draft={kept?.of({
            words: ["title", "prompt"],
            chosen: encodeChosen({ trigger: trigger.chosen, destination: chosen }),
            at: projectId,
          })}
          onSubmit={(form) => {
            const secret = text(form, "secret");
            if (text(form, "prompt") === "") {
              return notDone("Describe what to do");
            }
            return Effect.all({ trigger: trigger.triggerFrom(form), destination: destinationWith(known.work) }).pipe(
              Effect.flatMap((when) =>
                save.run({
                  id: automation?.id,
                  projectId,
                  ...(projectId === null ? { zoneId: zoneForNew() } : {}),
                  title: text(form, "title"),
                  prompt: text(form, "prompt"),
                  ...when,
                  isOn: automation?.isOn ?? true,
                  ...(secret === "" ? {} : { secret }),
                }),
              ),
              Effect.map(() => {
                kept?.done();
              }),
            );
          }}
        >
          <Field
            label="Name"
            name="title"
            required
            defaultValue={automation?.title ?? typed["title"] ?? begins?.title}
            placeholder="Morning review"
          />
          <FieldGroup label="What to do">
            <MessageField
              name="prompt"
              initial={automation?.prompt ?? typed["prompt"] ?? begins?.prompt ?? ""}
              placeholder="Look at what was merged yesterday, and write down what could break"
              projectId={projectId}
            />
          </FieldGroup>
          {trigger.fields}
          <FieldGroup
            label="Project"
            {...(projectId === null ? { hint: "Loft creates a new project with the same name." } : {})}
          >
            <ProjectField none="New project" value={projectId} onChange={setProjectId} />
          </FieldGroup>
          {fieldsWith(known.fields)}
        </FormDialog>
      )}
    </WorkFields>
  );
}
