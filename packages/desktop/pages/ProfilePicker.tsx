import { DndContext, pointerWithin, useDraggable, useDroppable } from "@dnd-kit/core";
import { Button } from "@loft/ui/button";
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
import { useRef, useState } from "react";

import type { Server } from "../src/address.ts";
import type { LocalState } from "../src/contract.ts";
import { orderedServers } from "../src/Kept.ts";
import type { ServerUsed } from "../src/Kept.ts";
import type { Problem } from "../src/ServerProblem.ts";
import { isMoving, LocalMenu } from "./LocalMenu.tsx";
import { nameOf, tell } from "./problems.ts";
import { Stage } from "./Stage.tsx";

const END_DROP = "drop:end";
const PIN_DROP = "drop:pin";
const RECENT_DROP = "drop:recent";

interface ProfilePickerProps {
  readonly servers: ReadonlyArray<Server>;
  readonly pinnedServers: ReadonlyArray<Server>;
  readonly lastUsed: ReadonlyArray<ServerUsed>;
  readonly askOnLaunch: boolean;
  readonly local: Server | null;
  readonly hasLocal: boolean;
  readonly localState: LocalState;
  readonly localProblem: string | null;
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
  if (overId === END_DROP) {
    return currentPinned.at(-1) === activeId
      ? undefined
      : [...currentPinned.filter((server) => server !== activeId), activeId];
  }

  const to = overId === PIN_DROP ? 0 : currentPinned.findIndex((server) => server === overId);
  if (from === to) {
    return undefined;
  }

  const others = from < 0 ? currentPinned : currentPinned.toSpliced(from, 1);
  return to < 0 ? others : others.toSpliced(to, 0, activeId);
}

const localStatusText = (state: LocalState): string => {
  switch (state) {
    case "running":
      return "Running";
    case "stopped":
      return "Stopped";
    case "starting":
      return "Starting…";
    case "stopping":
      return "Stopping…";
    case "restarting":
      return "Restarting…";
    case "deleting":
      return "Deleting…";
    case "failing":
      return "Needs attention";
    case "none":
      return "Local server";
  }
};

interface RowProps {
  readonly server: Server;
  readonly localState: LocalState | undefined;
  readonly localProblem: string | null;
  readonly isPinned: boolean;
  readonly isMostRecent: boolean;
  readonly asked: Server | undefined;
  readonly onConnect: () => void;
  readonly onTogglePin: () => void;
  readonly onRemove: () => void;
  readonly onRemoveLocal: () => Promise<void>;
  readonly offset: number | undefined;
  readonly isLastPin: boolean;
}

function ProfileRow({
  server,
  localState,
  localProblem,
  isPinned,
  isMostRecent,
  asked,
  onConnect,
  onTogglePin,
  onRemove,
  onRemoveLocal,
  offset,
  isLastPin,
}: RowProps) {
  const title = localState === undefined ? nameOf(server) : "This computer";
  const disabled = asked !== undefined;
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: server, disabled });
  const { setNodeRef: setTarget } = useDroppable({ id: server });

  return (
    <li data-server={server} data-pinned={isPinned} className="relative list-none">
      <div ref={setTarget} className={cn("pointer-events-none absolute inset-0", isLastPin && "bottom-1/3")} />
      {isLastPin && <EndOfPinned />}
      <div
        ref={setNodeRef}
        style={{ opacity: isDragging ? 0 : undefined, transform: shift(offset) }}
        className={cn(
          "group flex items-center rounded-lg pe-2 hover:bg-card focus-within:bg-card",
          offset !== undefined && "motion-safe:transition-transform",
        )}
      >
        <span
          aria-hidden
          {...listeners}
          data-drag-handle=""
          className="flex h-13 cursor-grab items-center ps-2 pe-1 text-muted-foreground/50 group-hover:text-muted-foreground"
        >
          <GripVerticalIcon className="size-4" />
        </span>
        <button
          {...listeners}
          type="button"
          className="flex min-h-13 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg px-2 text-left text-sm select-none focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
          disabled={disabled || (localState !== undefined && isMoving(localState))}
          onClick={onConnect}
        >
          {asked === server || (localState !== undefined && isMoving(localState)) ? (
            <span className="grid size-5 shrink-0 place-items-center">
              <Spinner size="sm" tone="muted" />
            </span>
          ) : localState !== undefined ? (
            <LaptopIcon aria-hidden className="size-5 shrink-0 text-primary" />
          ) : (
            <ServerIcon aria-hidden className="size-5 shrink-0 text-muted-foreground" />
          )}
          <span className="min-w-0 py-2">
            <span className="block truncate font-medium">{title}</span>
            {localProblem !== null && (
              <span role="alert" className="block text-xs text-destructive-foreground">
                {localProblem.split("\n")[0]}
              </span>
            )}
          </span>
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
        {localState === undefined ? (
          <Tip says="Remove this server and sign out">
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
        ) : (
          <LocalMenu state={localState} isDisabled={disabled} onRemove={onRemoveLocal} />
        )}
      </div>
    </li>
  );
}

function EndOfPinned() {
  const { setNodeRef } = useDroppable({ id: END_DROP });
  return <div ref={setNodeRef} className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3" />;
}

const shift = (offset: number | undefined) => (offset === undefined ? undefined : `translateY(${offset * 100}%)`);

function GroupLabel({
  pinned,
  empty,
  offset,
}: {
  readonly pinned: boolean;
  readonly empty: boolean;
  readonly offset?: number | undefined;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: pinned ? PIN_DROP : RECENT_DROP });
  const Icon = pinned ? PinIcon : ClockIcon;
  return (
    <li ref={setNodeRef} data-zone={pinned ? "pinned" : "recent"}>
      <div
        style={{ transform: shift(offset) }}
        className={cn(
          offset !== undefined && "motion-safe:transition-transform",
          "flex h-13 list-none items-center gap-2 rounded-lg px-2 text-xs text-muted-foreground transition-colors",
          empty && "border border-dashed border-border/70",
          isOver && "bg-primary/10 text-primary ring-1 ring-primary ring-inset",
        )}
      >
        <Icon aria-hidden className="size-4" />
        <h2 className="font-medium">{pinned ? "Pinned" : "Recent"}</h2>
        {empty && <span className="ms-auto">{pinned ? "Drag here to pin" : "Drag here to unpin"}</span>}
      </div>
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
  localProblem,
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
  const wasDragged = useRef(false);
  const [dragged, setDragged] = useState<Server>();
  const [target, setTarget] = useState<string>();
  const { pinned, unpinned } = orderedServers({ servers, pinnedServers, lastUsed });
  const slots = [...pinned, RECENT_DROP, ...unpinned];
  const next = dragged === undefined || target === undefined ? undefined : nextPinnedOrder(pinned, dragged, target);
  const preview =
    next === undefined
      ? slots
      : [...next, RECENT_DROP, ...orderedServers({ servers, pinnedServers: next, lastUsed }).unpinned];
  const offsetOf = (id: string) => (dragged === undefined ? undefined : preview.indexOf(id) - slots.indexOf(id));

  const isAsking = asked !== undefined;
  const told = failed === null || isAsking ? undefined : tell(failed.problem, failed.server);

  const clearDrag = () => {
    setDragged(undefined);
    setTarget(undefined);
  };

  const row = (server: Server, isPinned: boolean) => (
    <ProfileRow
      key={server}
      server={server}
      offset={offsetOf(server)}
      isLastPin={server === pinned.at(-1)}
      isPinned={isPinned}
      isMostRecent={server === servers[0]}
      localState={server === local ? localState : undefined}
      localProblem={server === local ? localProblem : null}
      asked={asked}
      onConnect={() => onConnect(server, false)}
      onTogglePin={() => onPinChange(isPinned ? pinned.filter((other) => other !== server) : [server, ...pinned])}
      onRemove={() => onForget(server)}
      onRemoveLocal={onRemoveLocal}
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
        onDragStart={({ active }) => {
          wasDragged.current = true;
          setDragged(servers.find((server) => server === active.id));
        }}
        onDragOver={({ over }) => setTarget(over === null ? undefined : String(over.id))}
        onDragCancel={clearDrag}
        onDragEnd={({ active, over }) => {
          clearDrag();
          const server = servers.find((item) => item === active.id);
          if (server === undefined || over === null) {
            return;
          }

          const order = nextPinnedOrder(pinned, server, String(over.id));
          if (order !== undefined) {
            onPinChange(order);
          }
        }}
      >
        {/* Reserve a heading’s height so revealing a target never moves a row under the pointer. */}
        <ul
          className={cn(
            "-mx-2 min-w-0 select-none",
            pinned.length === 0 && "-mt-4",
            unpinned.length === 0 && "-mb-4",
            dragged === undefined && pinned.length === 0 && "pt-13",
            dragged === undefined && unpinned.length === 0 && "pb-13",
          )}
          onPointerDownCapture={() => {
            wasDragged.current = false;
          }}
          onClickCapture={(event) => {
            if (wasDragged.current && event.detail !== 0) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
        >
          {(pinned.length > 0 || dragged !== undefined) && <GroupLabel pinned empty={pinned.length === 0} />}
          {pinned.map((server) => row(server, true))}
          {(unpinned.length > 0 || dragged !== undefined) && (
            <GroupLabel pinned={false} empty={unpinned.length === 0} offset={offsetOf(RECENT_DROP)} />
          )}
          {unpinned.map((server) => row(server, false))}
        </ul>
        <Flying />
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
    </Stage>
  );
}
