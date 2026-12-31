import type * as Thread from "@loft/domain/Thread";
import type { EventSource } from "@loft/domain/Subscription";
import { FieldGroup, OneOf, SwitchField } from "@loft/ui/fields";

import { useThread } from "@loft/client/queries/broughtThreads";
import { useProjects, useThreads } from "@loft/client/queries/lists";
import { WherePicker } from "#/components/subscriptions/WherePicker.tsx";
import { eventInWords } from "@loft/domain/loftEvents";
import type { Where } from "@loft/domain/loftEvents";

interface OwnEventFieldsProps {
  readonly threadId: Thread.ThreadId;
  readonly events: EventSource["events"];
  readonly event: string;
  readonly onEvent: (event: string) => void;
  /** Without it, the project of the thread. */
  readonly where: Where | undefined;
  readonly onWhere: (where: Where) => void;
}

/** Where a thread is, until somebody chooses another place. */
export function useWhere(threadId: Thread.ThreadId, chosen: Where | undefined): Where | undefined {
  const id = useThread(threadId).thread?.projectId;
  return chosen ?? (id === undefined ? undefined : { kind: "project", id, isInsideToo: false });
}

/** What Loft tells of its own threads: which of them, and what they do. */
export function OwnEventFields({ threadId, events, event, onEvent, where: chosen, onWhere }: OwnEventFieldsProps) {
  const threads = useThreads();
  const projects = useProjects();
  const where = useWhere(threadId, chosen);
  const own = projects.find(({ id }) => id === threads.find((one) => one.id === threadId)?.projectId);
  // As far as its agent could read.
  const near = projects.filter(({ zoneId }) => zoneId === own?.zoneId);
  const nearIds = new Set(near.map(({ id }) => id));
  const hasInside = where?.kind === "project" && projects.some(({ parentId }) => parentId === where.id);
  return (
    <>
      <OneOf
        label="When a thread"
        options={events.map(({ name }) => ({ id: name, name: eventInWords(name) }))}
        value={event}
        onChange={onEvent}
      />
      <FieldGroup label="In">
        <WherePicker
          value={where}
          threads={threads.filter(
            ({ id, parent, projectId }) => id !== threadId && parent === null && nearIds.has(projectId),
          )}
          projects={near}
          all={projects}
          onPick={(picked) => {
            onWhere(picked.kind === "thread" ? picked : { ...picked, isInsideToo: false });
          }}
        />
      </FieldGroup>
      {hasInside && (
        <SwitchField
          label="And all inside"
          checked={where.isInsideToo}
          onChange={(isInsideToo) => {
            onWhere({ ...where, isInsideToo });
          }}
        />
      )}
    </>
  );
}
