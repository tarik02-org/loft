import { canUpdate, describeMachine, isAwake, linksGo, machineState, waysWith } from "@loft/client/equipment/machines";
import { useSaveEnvironment } from "@loft/client/queries/environments";
import { useLinksTo } from "@loft/client/queries/files";
import { useRemoveMachine, useSleepTimes, useUpdateMachine } from "@loft/client/queries/machines";
import { useEnvironmentProviders, useEnvironments, useProjects } from "@loft/client/queries/lists";
import { useEnvironment, useTemplateUpdate } from "@loft/client/queries/together";
import { snoozeOptions } from "@loft/client/waking/snooze";
import { ENVIRONMENT_NAME } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import type { Machine, UpdateMachine } from "@loft/domain/Machine";
import { useStart } from "@loft/plugin/client/start";
import { usePlaceEntries } from "@loft/plugin/web/Entries";
import { MenuButton } from "@loft/ui/ContextMenu";
import type { MenuEntry, Opening } from "@loft/ui/ContextMenu";
import { ConfirmDialog, DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { Field, text } from "@loft/ui/fields";
import { useNow } from "@loft/ui/useNow";
import { wakeTime } from "@loft/utils/wallClock";
import { useNavigate } from "@tanstack/react-router";
import * as Effect from "effect/Effect";
import {
  AlarmClockIcon,
  ArchiveIcon,
  LayoutTemplateIcon,
  MoonIcon,
  PencilIcon,
  PinIcon,
  RotateCcwIcon,
  SlidersHorizontalIcon,
  SquareTerminalIcon,
  SunIcon,
  Trash2Icon,
} from "lucide-react";
import { useContext, useState } from "react";
import type { ReactElement, ReactNode } from "react";

import { ProjectContext } from "#/components/dock/DockContext.tsx";
import { useAskSandbox, WAKE } from "#/components/environments/pastLimit.ts";
import { RenewDialog } from "#/components/environments/RenewDialog.tsx";
import { SizeDialog } from "#/components/environments/SizeDialog.tsx";

/** Opens a terminal tab for a sandbox: inside its project's dock when it has one, or as a page of its own. */
export function useOpenSandboxTerminal() {
  const project = useContext(ProjectContext);
  const projects = useProjects();
  const navigate = useNavigate();
  return (machine: Machine) => {
    const { environmentId, projectId } = machine;
    // Always route through the persistent project dock so unmounting a transient menu (like EnvironmentNotices) cannot drop the opened tab.
    const targetProjectId =
      project !== undefined && (projectId === project.id || project.environmentIds.includes(environmentId))
        ? project.id
        : projectId !== null && projects.some(({ id }) => id === projectId)
          ? projectId
          : undefined;
    if (targetProjectId !== undefined) {
      void navigate({
        to: "/projects/$projectId",
        params: { projectId: targetProjectId },
        search: { terminal: environmentId },
      });
      return;
    }
    void navigate({ to: "/sandboxes/$environmentId/terminal", params: { environmentId } });
  };
}

type EnvironmentMenuProps = Opening & {
  readonly machine: Machine;
  readonly render: ReactElement;
  readonly children: ReactNode;
};

/** It is only drawn while the menu is open. */
function MachineNow({ machine }: Pick<EnvironmentMenuProps, "machine">) {
  const now = useNow();
  useSleepTimes();
  return <p>{describeMachine(machine, now)}</p>;
}

/** All that can be done to an environment that Loft made, under a button. What it is now is said on top. */
export function EnvironmentMenu({ machine, render, children, ...opening }: EnvironmentMenuProps) {
  const { environmentId } = machine;
  const { name } = useEnvironment(environmentId);
  const environment = useEnvironments().find(({ id }) => id === environmentId);
  const placeEntries = usePlaceEntries();
  const openTerminal = useOpenSandboxTerminal();
  const now = useNow();
  const update = useUpdateMachine();
  const change = (wanted: UpdateMachine) => {
    // The menu closes with the press.
    update.mutate({ environmentId, ...wanted }, { failed: `Couldn't change ${name}` });
  };
  const start = useStart();
  const askSandbox = useAskSandbox();
  const wake = () => {
    start(askSandbox(update.run, { environmentId, wanted: "hot" }, { failed: `Couldn't wake ${name}`, again: WAKE }));
  };
  const remove = useRemoveMachine();
  const [removing, setRemoving] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [resizing, setResizing] = useState(false);
  const [renewing, setRenewing] = useState(false);
  const newer = useTemplateUpdate(machine);
  const provider = useEnvironmentProviders().find(({ id }) => id === machine.spec.provider);
  const links = useLinksTo(removing ? environmentId : undefined);
  const ways = waysWith(machine, now);
  const { state, wanted, isAway } = machine;
  const canResize =
    (provider?.can.resize ?? []).length > 0 &&
    !isAway &&
    state !== "requested" &&
    state !== "lost" &&
    wanted !== "deleted";
  const entries: ReadonlyArray<MenuEntry> = [
    ways.wake !== undefined && {
      label: ways.wake.label,
      icon: ways.wake.isAgain ? RotateCcwIcon : SunIcon,
      onSelect: wake,
    },
    ways.sleep !== undefined && {
      label: "Put to sleep",
      icon: MoonIcon,
      detail: ways.sleep,
      onSelect: () => {
        change({ wanted: "cold" });
      },
    },
    ways.canHold && {
      label: "Keep awake",
      icon: AlarmClockIcon,
      items: [
        ...snoozeOptions(now).map(({ label, until }) => ({
          label,
          detail: wakeTime(until, now),
          onSelect: () => {
            change({ heldUntil: until });
          },
        })),
        ...(ways.isHeld
          ? [
              {
                label: "No longer",
                onSelect: () => {
                  change({ heldUntil: null });
                },
              },
            ]
          : []),
      ],
    },
    ways.canArchive && {
      label: "Archive now",
      icon: ArchiveIcon,
      detail: "Keeps only its folders",
      onSelect: () => {
        change({ wanted: "archived" });
      },
    },
    newer !== undefined &&
      canUpdate(machine) && {
        label: "Update to the template…",
        icon: LayoutTemplateIcon,
        onSelect: () => {
          setRenewing(true);
        },
      },
    environment !== undefined &&
      wanted !== "deleted" && {
        label: "Rename…",
        icon: PencilIcon,
        onSelect: () => {
          setRenaming(true);
        },
      },
    canResize && {
      label: "Size…",
      icon: SlidersHorizontalIcon,
      onSelect: () => {
        setResizing(true);
      },
    },
    ways.canTerminal && {
      label: "Terminal",
      icon: SquareTerminalIcon,
      ...(!isAwake(machine) && wanted !== "hot" ? { detail: "Wakes it up" } : {}),
      onSelect: () => {
        openTerminal(machine);
      },
    },
    ...(environment === undefined ? [] : placeEntries({ environment })),
    "separator",
    ways.canKeep && {
      label: "Keep for good",
      detail: "Even after its thread is deleted",
      icon: PinIcon,
      onSelect: () => {
        change({ kept: true });
      },
    },
    {
      label: "Delete…",
      icon: Trash2Icon,
      destructive: true,
      disabled: !ways.canDelete,
      onSelect: () => {
        setRemoving(true);
      },
    },
  ];
  return (
    <>
      <MenuButton
        {...opening}
        entries={entries}
        render={render}
        heading={
          <>
            <p className="text-sm font-medium text-foreground">
              {name} · {machineState(machine).word}
            </p>
            <MachineNow machine={machine} />
            {machine.kept && <p>Kept for good. Only you can delete it.</p>}
          </>
        }
      >
        {children}
      </MenuButton>
      <DialogPresence>
        {removing ? (
          <ConfirmDialog
            title={`Delete ${name}?`}
            description={`Everything in it and its archive will be deleted, and running programs stop. This can't be undone.${linksGo(links)}`}
            action="Delete"
            onConfirm={() => remove.mutateAsync(environmentId)}
            onClose={() => {
              setRemoving(false);
            }}
          />
        ) : renewing && newer !== undefined ? (
          <RenewDialog
            name={name}
            machine={machine}
            update={newer}
            onClose={() => {
              setRenewing(false);
            }}
          />
        ) : renaming && environment !== undefined ? (
          <RenameDialog
            environment={environment}
            onClose={() => {
              setRenaming(false);
            }}
          />
        ) : resizing ? (
          <SizeDialog
            name={name}
            machine={machine}
            onClose={() => {
              setResizing(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </>
  );
}

function RenameDialog({ environment, onClose }: { readonly environment: Environment; readonly onClose: () => void }) {
  const save = useSaveEnvironment();
  const { id, name, target, zones, copies, folder, shell } = environment;
  return (
    <FormDialog
      title={`Rename ${name}`}
      action="Rename"
      onClose={onClose}
      onSubmit={(form) => {
        const next = text(form, "name").trim();
        if (next === name) {
          return Effect.void;
        }
        return save.run({
          id,
          name: next,
          target: target._tag === "Made" ? { ...target, isNamed: true } : target,
          zones,
          ...(copies === undefined ? {} : { copies }),
          ...(folder === undefined ? {} : { folder }),
          ...(shell === undefined ? {} : { shell }),
        });
      }}
    >
      <Field label="Name" name="name" hint="Agents use this name." required {...ENVIRONMENT_NAME} defaultValue={name} />
    </FormDialog>
  );
}
