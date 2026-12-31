import type { SettingsPart } from "@loft/domain/SettingsPart";
import { saysMore } from "@loft/domain/quotes";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { useBringThreads, useEnvironments, useProjects, useThreads, useZones } from "@loft/plugin/client/known";
import { AUTHORS } from "@loft/domain/Citation";
import { TextDiff } from "@loft/ui/TextDiff";
import { Button } from "@loft/ui/button";
import { DialogPresence, ViewDialog } from "@loft/ui/dialogs";
import { useFirstRows } from "@loft/ui/firstRows";
import { Problem, State, Unread } from "@loft/ui/notes";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { useNow } from "@loft/ui/useNow";
import * as Elapsed from "@loft/utils/Elapsed";
import { capitalize } from "effect/String";
import { useState } from "react";

import type { MemoryBatchId, MemoryBatchLine, MemoryState } from "../Memory.ts";
import { useMemoryBatch, useMemoryHistory, useUndoMemories } from "../client/memory.ts";
import { TYPES, describeStep, placeName } from "./places.ts";

const STEPS_NAMED = 4;

/** What was changed, by whom, to look at and to take back. */
export function MemoryHistory({ part }: { readonly part: SettingsPart }) {
  const threads = useThreads();
  const { data: history = [], error } = useMemoryHistory();
  const undo = useUndoMemories();
  useBringThreads(history.map(({ threadId }) => threadId));
  const now = useNow();
  const [looking, setLooking] = useState<MemoryBatchLine>();
  const byWhom = ({ isByAgent, threadId }: MemoryBatchLine) => {
    const thread = threads.find(({ id }) => id === threadId);
    return !isByAgent ? "you" : thread === undefined ? "an agent" : `the agent of “${thread.title}”`;
  };
  const whenAndWho = (batch: MemoryBatchLine) => {
    return `${capitalize(Elapsed.ago(batch.createdAt, now))} by ${byWhom(batch)}`;
  };
  const draw = (batch: MemoryBatchLine) => {
    const { id, message, steps, isUndone } = batch;
    const named = steps.slice(0, STEPS_NAMED).map(describeStep);
    const more = steps.length - named.length;
    // Its title says already what became of the only one.
    const isSaid = steps.length === 1 && steps.some(({ before, after }) => message.endsWith((after ?? before).name));
    return (
      <SettingsRow
        key={id}
        id={null}
        title={message}
        onOpen={() => {
          setLooking(batch);
        }}
        description={[
          whenAndWho(batch),
          ...(isSaid ? [] : [[...named, ...(more > 0 ? [`${more} more`] : [])].join(", ")]),
        ].join(" · ")}
        state={isUndone ? <State tone="quiet">Undone</State> : undefined}
        control={
          !isUndone && (
            <Button
              size="xs"
              variant="outline"
              aria-label={`Undo: ${message}`}
              disabled={undo.isPending}
              onClick={() => {
                undo.mutate(id, { failed: SHOWN_HERE });
              }}
            >
              Undo
            </Button>
          )
        }
      ></SettingsRow>
    );
  };
  const { action, rows } = useFirstRows(history.map(draw));
  if (history.length === 0 && error === null) {
    return null;
  }
  return (
    <>
      <SettingsSection {...part} more="You can undo a change until something in it changes again." action={action}>
        {history.length === 0 && <Unread error={error} />}
        {rows}
      </SettingsSection>
      <Problem error={undo.error} />
      <Problem error={history.length === 0 ? null : error} />
      <DialogPresence>
        {looking === undefined ? undefined : (
          <BatchDialog
            batchId={looking.id}
            title={looking.message}
            description={whenAndWho(looking)}
            onClose={() => {
              setLooking(undefined);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}

interface BatchDialogProps {
  readonly batchId: MemoryBatchId;
  readonly title: string;
  readonly description: string;
  readonly onClose: () => void;
}

function BatchDialog({ batchId, title, description, onClose }: BatchDialogProps) {
  const lists = { zones: useZones(), projects: useProjects(), environments: useEnvironments() };
  const { data: batch, error } = useMemoryBatch(batchId);
  const written = (state: MemoryState | null) =>
    state === null
      ? ""
      : [
          `${state.name}: ${state.description}`,
          `${placeName(state.scope, lists)}, ${TYPES[state.type]}`,
          "",
          state.body,
          ...state.origins.flatMap(({ text, reference, isQuoted }) => [
            "",
            `Why: ${text}`,
            ...(reference === null || !isQuoted || !saysMore(reference.words, text)
              ? []
              : [`${AUTHORS[reference.who]}: ${reference.words}`]),
          ]),
          "",
        ].join("\n");
  return (
    <ViewDialog
      width="sm:max-w-3xl"
      title={title}
      description={description}
      error={error}
      closing="Done"
      onClose={onClose}
    >
      {batch?.steps.map((step) => {
        const name = `${(step.after ?? step.before).name}.md`;
        return (
          <section
            key={step.memoryId}
            aria-label={describeStep(step)}
            className="overflow-hidden rounded-lg border bg-background"
          >
            <h3 className="border-b bg-muted/45 px-3 py-1.5 text-xs">{describeStep(step)}</h3>
            <TextDiff name={name} before={written(step.before)} after={written(step.after)} />
          </section>
        );
      })}
    </ViewDialog>
  );
}
