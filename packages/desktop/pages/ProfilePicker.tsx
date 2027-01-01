import { DndContext, pointerWithin, useDraggable, useDroppable } from "@dnd-kit/core";
import type { LocalServerState } from "@loft/domain/LocalServer";
import { Button } from "@loft/ui/button";
import { ConfirmDialog, DialogPresence } from "@loft/ui/dialogs";
import { Flying, useDragSensors } from "@loft/ui/dragging";
import { Note } from "@loft/ui/notes";
import { Spinner } from "@loft/ui/spinner";
import { Switch } from "@loft/ui/switch";
import { Tip } from "@loft/ui/Tip";
import { cn } from "@loft/ui/utils";
import {
  ClockIcon,
  GripVerticalIcon,
  LaptopIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  ServerIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import type { Server } from "../src/address.ts";
import { orderedServers } from "../src/Kept.ts";
import type { ServerUsed } from "../src/Kept.ts";
import type { Problem } from "../src/ServerProblem.ts";
import { nameOf, tell } from "./problems.ts";
import { Stage } from "./Stage.tsx";

const PIN_DROP = "drop:pin";
const RECENT_DROP = "drop:recent";

interface ProfilePickerProps {
  readonly servers: ReadonlyArray<Server>;
  readonly pinnedServers: ReadonlyArray<Server>;
  readonly lastUsed: ReadonlyArray<ServerUsed>;
  readonly askOnLaunch: boolean;
  readonly local: Server | null;
  readonly hasLocal: boolean;
  readonly localState: LocalServerState["state"];
  readonly asked: Server | undefined;
  readonly failed: { readonly server: Server; readonly problem: Problem } | null;
  readonly trouble: string | undefined;
  readonly onConnect: (server: Server, isOpenWell: boolean) => void;
  readonly onUseLocal: () => void;
  readonly onAddServer: () => void;
  readonly onForget: (server: Server) => void;
  readonly onRemoveLocal: () => Promise<void>;
  readonly onPinChange: (pinned: ReadonlyArray<Server>) => void;
  readonly onAskOnLaunchChange: (ask: boolean) => void;
}

/**
 * Computes the next pinned order when dragging `activeId` over `overId`.
 * Returns `undefined` when nothing changes.
 */
export function nextPinnedOrder(
  currentPinned: ReadonlyArray<Server>,
  activeId: Server,
  overId: string,
): ReadonlyArray<Server> | undefined {
  const from = currentPinned.indexOf(activeId);
  const to = overId === PIN_DROP ? 0 : currentPinned.findIndex((server) => server === overId);
  if (from === to) {
    return undefined;
  }

  const others = from < 0 ? currentPinned : currentPinned.toSpliced(from, 1);
  return to < 0 ? others : others.toSpliced(to, 0, activeId);
}

const localStatusText = (state: LocalServerState["state"]): string => {
  switch (state) {
    case "running":
      return "Running";
    case "stopped":
      return "Stopped";
    case "starting":
      return "Starting…";
    case "failing":
      return "Needs attention";
    case "none":
      return "Local server";
  }
};

interface RowProps {
  readonly server: Server;
  readonly localState: LocalServerState["state"] | undefined;
  readonly isPinned: boolean;
  readonly isMostRecent: boolean;
  readonly asked: Server | undefined;
  readonly onConnect: () => void;
  readonly onTogglePin: () => void;
  readonly onRemove: () => void;
  readonly draggedIndex: number;
  readonly index: number;
}

function ProfileRow({
  server,
  localState,
  isPinned,
  isMostRecent,
  asked,
  onConnect,
  onTogglePin,
  onRemove,
  draggedIndex,
  index,
}: RowProps) {
  const title = localState === undefined ? nameOf(server) : "This computer";
  const disabled = asked !== undefined;
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: server, disabled });
  const { setNodeRef: setTarget, isOver } = useDroppable({ id: server });
  const showLine = isOver && isPinned && !isDragging;
  const after = draggedIndex >= 0 && draggedIndex < index;

  return (
    <li ref={setTarget} data-server={server} data-pinned={isPinned} className="relative list-none">
      <div
        ref={setNodeRef}
        style={{ opacity: isDragging ? 0.24 : undefined }}
        className="group flex items-center rounded-lg pe-2 transition-colors hover:bg-card focus-within:bg-card"
      >
        <button
          {...listeners}
          type="button"
          data-drag-handle=""
          className="flex h-13 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg px-2 text-left text-sm select-none focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
          disabled={disabled}
          onClick={onConnect}
        >
          <GripVerticalIcon
            aria-hidden
            className="size-4 shrink-0 cursor-grab text-muted-foreground/50 group-hover:text-muted-foreground"
          />
          {asked === server ? (
            <Spinner size="sm" tone="muted" />
          ) : localState !== undefined ? (
            <LaptopIcon aria-hidden className="size-5 shrink-0 text-primary" />
          ) : (
            <ServerIcon aria-hidden className="size-5 shrink-0 text-muted-foreground" />
          )}
          <span className="truncate font-medium">{title}</span>
          {localState !== undefined ? (
            <span className="ms-auto flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
              {localState === "running" && <span aria-hidden className="size-1.5 rounded-full bg-success" />}
              {localStatusText(localState)}
            </span>
          ) : (
            isMostRecent && <span className="ms-auto shrink-0 text-xs text-muted-foreground">Last used</span>
          )}
        </button>
        <Tip says={isPinned ? "Unpin" : "Pin to top"}>
          <Button
            variant="ghost-muted"
            size="icon-sm"
            aria-label={`${isPinned ? "Unpin" : "Pin"} ${title}`}
            disabled={disabled}
            onClick={onTogglePin}
            className={cn(
              "transition-opacity group-hover:opacity-100 group-focus-within:opacity-100",
              isPinned ? "text-primary" : "opacity-50",
            )}
          >
            {isPinned ? <PinOffIcon /> : <PinIcon />}
          </Button>
        </Tip>
        <Tip says={localState !== undefined ? "Remove Loft from this computer" : "Remove this server and sign out"}>
          <Button
            variant="ghost-muted"
            size="icon-sm"
            aria-label={`Remove ${title}`}
            disabled={disabled}
            onClick={onRemove}
            className="transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 hover:text-destructive-foreground pointer-fine:opacity-0"
          >
            <XIcon />
          </Button>
        </Tip>
      </div>
      {showLine && (
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute -inset-x-2 z-10 h-0.5 rounded-full bg-primary before:absolute before:-top-0.5 before:size-1.5 before:rounded-full before:bg-primary",
            after ? "-bottom-px" : "-top-px",
          )}
        />
      )}
    </li>
  );
}

function GroupLabel({
  pinned,
  empty,
  highlight,
}: {
  readonly pinned: boolean;
  readonly empty: boolean;
  readonly highlight: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: pinned ? PIN_DROP : RECENT_DROP });
  const Icon = pinned ? PinIcon : ClockIcon;
  return (
    <li
      ref={setNodeRef}
      data-zone={pinned ? "pinned" : "recent"}
      className={cn(
        "flex h-11 list-none items-center gap-2 rounded-lg px-2 text-xs text-muted-foreground transition-colors",
        empty && "border border-dashed border-border/70",
        (highlight || isOver) && "bg-primary/10 text-primary ring-1 ring-primary ring-inset",
      )}
    >
      <Icon aria-hidden className="size-4" />
      <h2 className="font-medium">{pinned ? "Pinned" : "Recent"}</h2>
      {empty && <span className="ms-auto">{pinned ? "Drag here to pin" : "Drag here to unpin"}</span>}
    </li>
  );
}

export function ProfilePicker({
  servers,
  pinnedServers,
  lastUsed,
  askOnLaunch,
  local,
  hasLocal,
  localState,
  asked,
  failed,
  trouble,
  onConnect,
  onUseLocal,
  onAddServer,
  onForget,
  onRemoveLocal,
  onPinChange,
  onAskOnLaunchChange,
}: ProfilePickerProps) {
  const [removing, setRemoving] = useState(false);
  const [dragged, setDragged] = useState<string>();
  const [target, setTarget] = useState<string>();
  const { pinned, unpinned } = orderedServers({ servers, pinnedServers, lastUsed });
  const draggedIndex = pinned.findIndex((server) => server === dragged);
  const isAsking = asked !== undefined;
  const told = failed === null || isAsking ? undefined : tell(failed.problem, failed.server);

  const clearDrag = () => {
    setDragged(undefined);
    setTarget(undefined);
  };

  const row = (server: Server, index: number, isPinned: boolean) => (
    <ProfileRow
      key={server}
      server={server}
      index={index}
      draggedIndex={draggedIndex}
      isPinned={isPinned}
      isMostRecent={server === servers[0]}
      localState={server === local ? localState : undefined}
      asked={asked}
      onConnect={() => onConnect(server, false)}
      onTogglePin={() => onPinChange(isPinned ? pinned.filter((other) => other !== server) : [server, ...pinned])}
      onRemove={() => {
        if (server === local) {
          setRemoving(true);
        } else {
          onForget(server);
        }
      }}
    />
  );

  return (
    <Stage title="Choose a server">
      {told !== undefined && (
        <Note tone={failed?.problem.reason === "open" ? "warning" : "bad"} role="alert">
          {told.says}.
        </Note>
      )}
      {trouble !== undefined && (
        <Note tone="bad" role="alert">
          {trouble}
        </Note>
      )}

      <DndContext
        sensors={useDragSensors()}
        collisionDetection={pointerWithin}
        onDragStart={({ active }) => setDragged(String(active.id))}
        onDragOver={({ over }) => setTarget(over === null ? undefined : String(over.id))}
        onDragCancel={clearDrag}
        onDragEnd={({ active, over }) => {
          clearDrag();
          const server = servers.find((item) => item === active.id);
          if (server === undefined || over === null) {
            return;
          }

          const next = nextPinnedOrder(pinned, server, String(over.id));
          if (next !== undefined) {
            onPinChange(next);
          }
        }}
      >
        {/* Keep both targets and the source in place until release. */}
        <ul className="-mx-2 min-w-0 select-none">
          <GroupLabel
            pinned
            empty={pinned.length === 0}
            highlight={draggedIndex < 0 && pinned.some((server) => server === target)}
          />
          {pinned.map((server, index) => row(server, index, true))}
          <GroupLabel
            pinned={false}
            empty={unpinned.length === 0}
            highlight={draggedIndex >= 0 && unpinned.some((server) => server === target)}
          />
          {unpinned.map((server, index) => row(server, index, false))}
        </ul>
        <Flying isSheer />
      </DndContext>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-5">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" disabled={isAsking} onClick={onAddServer}>
            <PlusIcon aria-hidden className="size-3.5" />
            Add server
          </Button>
          {hasLocal && local === null && (
            <Button variant="ghost-muted" size="sm" disabled={isAsking} onClick={onUseLocal}>
              <LaptopIcon aria-hidden className="size-3.5" />
              Use this computer
            </Button>
          )}
        </div>
        {servers.length > 1 && (
          <label
            htmlFor="ask-on-launch"
            className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground"
          >
            <Switch
              id="ask-on-launch"
              size="sm"
              checked={askOnLaunch}
              disabled={isAsking}
              onCheckedChange={(checked) => {
                onAskOnLaunchChange(checked);
              }}
            />
            Ask on launch
          </label>
        )}
      </footer>

      <DialogPresence>
        {removing ? (
          <ConfirmDialog
            title="Remove Loft from this computer?"
            description="Loft stops, and running agents with it. Your threads, settings and credentials stay on this computer, and are back if you use Loft here again."
            action="Remove"
            onConfirm={onRemoveLocal}
            onClose={() => {
              setRemoving(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </Stage>
  );
}
