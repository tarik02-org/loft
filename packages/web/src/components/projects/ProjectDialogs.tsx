import { nameFrom } from "@loft/client/projects/branchFacts";
import { useEquip, useUpdateProject } from "@loft/client/queries/projects";
import { useUpdateThread } from "@loft/client/queries/threads";
import { untrustedIn } from "@loft/domain/Environment";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { Thing } from "@loft/domain/Permission";
import type { PluginId } from "@loft/domain/Plugin";
import type * as Project from "@loft/domain/Project";
import type { SplitPreview } from "@loft/domain/SplitPreview";
import type * as Thread from "@loft/domain/Thread";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { FailuresContext } from "@loft/plugin/host/failures";
import type { TellFailure } from "@loft/plugin/host/failures";
import { Field, text } from "@loft/ui/fields";
import { showFailure } from "@loft/ui/toasts";
import { createContext, useContext, useMemo, useState } from "react";
import type { ComponentProps, ReactElement, ReactNode } from "react";

import type { NewWay } from "#/components/environments/newWays.ts";
import { PluginDialog } from "#/components/plugins/PluginDialog.tsx";
import type { DrawDialog } from "#/components/plugins/pressed.ts";
import {
  FolderDialog,
  MakeProjectDialog,
  MoveDialog,
  NewEnvironmentDialog,
  NewRuleDialog,
  RemoveProjectDialog,
  SnoozeDialog,
  SubscriptionsDialog,
  TrustNamed,
  UnsavedDialog,
} from "#/components/kit/laterDialogs.ts";

/** What menus and commands ask about a project or a thread, and others about a host, wherever they are. */
export type Asked =
  | { readonly kind: "rename"; readonly project: Project.Project }
  | {
      readonly kind: "move";
      readonly projects: ReadonlyArray<Project.Project>;
      /** What is chosen at first; none for the top. */
      readonly target?: Project.ProjectId | null;
      readonly onDone?: () => void;
    }
  | {
      readonly kind: "remove";
      readonly projects: ReadonlyArray<Project.Project>;
      readonly onDone?: () => void;
    }
  | {
      readonly kind: "snooze";
      readonly projects: ReadonlyArray<Project.Project>;
      readonly onSnoozed?: () => void;
    }
  | { readonly kind: "ofPlugin"; readonly plugin: PluginId; readonly draw: DrawDialog }
  | { readonly kind: "makeProject"; readonly thread: Thread.Thread; readonly preview: SplitPreview }
  | { readonly kind: "renameThread"; readonly thread: Thread.Thread }
  | ({ readonly kind: "unsaved" } & Omit<ComponentProps<typeof UnsavedDialog>, "onClose">)
  | { readonly kind: "events"; readonly threadId: Thread.ThreadId }
  | { readonly kind: "trust"; readonly name: string }
  | { readonly kind: "environment"; readonly project: Project.Project; readonly way: NewWay }
  | { readonly kind: "rule"; readonly project: Project.Project; readonly things: ReadonlyArray<Thing> }
  | { readonly kind: "folder"; readonly project: Project.Project; readonly environmentId?: EnvironmentId };

const AskContext = createContext<((asked: Asked) => void) | undefined>(undefined);

/** Opens one of the dialogs. */
export function useAsk(): (asked: Asked) => void {
  const ask = useContext(AskContext);
  if (ask === undefined) {
    throw new Error("The dialogs of projects are in the app only");
  }
  return ask;
}

/** Has the dialogs once for all rows that open them. */
export function ProjectDialogs({ children }: { readonly children: ReactNode }) {
  const [asked, setAsked] = useState<Asked>();
  const onClose = useMemo(
    () => () => {
      setAsked(undefined);
    },
    [],
  );
  const tellFailure = useMemo(
    (): TellFailure => (failed, reason) => {
      const name = untrustedIn(reason);
      const onAct = () => {
        setAsked({ kind: "trust", name: name ?? "" });
      };
      showFailure(failed, reason, name === undefined ? undefined : { name: "Trust…", onAct });
    },
    [],
  );
  return (
    <AskContext value={setAsked}>
      <FailuresContext value={tellFailure}>{children}</FailuresContext>
      <DialogPresence>{asked === undefined ? undefined : dialogOf(asked, onClose)}</DialogPresence>
    </AskContext>
  );
}

function dialogOf(asked: Asked, onClose: () => void): ReactElement {
  switch (asked.kind) {
    case "rename":
      return <RenameProjectDialog project={asked.project} onClose={onClose} />;
    case "move":
      return <MoveDialog projects={asked.projects} target={asked.target} onClose={onClose} onDone={asked.onDone} />;
    case "snooze":
      return <SnoozeDialog projects={asked.projects} onClose={onClose} onSnoozed={asked.onSnoozed} />;
    case "remove":
      return <RemoveProjectDialog projects={asked.projects} onClose={onClose} onDone={asked.onDone} />;
    case "ofPlugin":
      return (
        <PluginDialog plugin={asked.plugin} onClose={onClose}>
          {asked.draw(onClose)}
        </PluginDialog>
      );
    case "makeProject":
      return <MakeProjectDialog thread={asked.thread} preview={asked.preview} onClose={onClose} />;
    case "renameThread":
      return <RenameThreadDialog thread={asked.thread} onClose={onClose} />;
    case "unsaved":
      return <UnsavedDialog {...asked} onClose={onClose} />;
    case "events":
      return <SubscriptionsDialog threadId={asked.threadId} onClose={onClose} />;
    case "trust":
      return <TrustNamed name={asked.name} onClose={onClose} />;
    case "environment":
      return <NewEnvironment project={asked.project} way={asked.way} onClose={onClose} />;
    case "rule":
      return <NewRuleDialog project={asked.project} things={asked.things} onClose={onClose} />;
    case "folder":
      return <FolderDialog project={asked.project} environmentId={asked.environmentId} onClose={onClose} />;
  }
}

/** Attached there once it is saved. */
function NewEnvironment({
  project,
  way,
  onClose,
}: {
  readonly project: Project.Project;
  readonly way: NewWay;
  readonly onClose: () => void;
}) {
  const { parentId, zoneId, environmentIds } = project;
  const equip = useEquip(project);
  return (
    <NewEnvironmentDialog
      way={way}
      zoneId={zoneId}
      onSaved={(made) => {
        equip.mutate(
          { parentId, environmentIds: [...environmentIds, made.id] },
          { failed: "Couldn't add the environment" },
        );
      }}
      onClose={onClose}
    />
  );
}

function RenameProjectDialog({
  project: { id, name },
  onClose,
}: {
  readonly project: Project.Project;
  readonly onClose: () => void;
}) {
  const update = useUpdateProject(id);
  return (
    <FormDialog
      title="Rename project"
      action="Rename"
      onClose={onClose}
      onSubmit={(form) => update.mutateAsync({ name: nameFrom(text(form, "name")) })}
    >
      <Field label="Name" name="name" defaultValue={name} hint="Leave empty to use the title of its first thread." />
    </FormDialog>
  );
}

function RenameThreadDialog({
  thread: { id, title },
  onClose,
}: {
  readonly thread: Thread.Thread;
  readonly onClose: () => void;
}) {
  const update = useUpdateThread(id);
  return (
    <FormDialog
      title="Rename thread"
      action="Rename"
      onClose={onClose}
      onSubmit={(form) => update.mutateAsync({ title: text(form, "title") })}
    >
      <Field label="Title" name="title" required defaultValue={title} />
    </FormDialog>
  );
}
