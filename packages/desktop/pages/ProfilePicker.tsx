import { closestCenter, DndContext, MeasuringStrategy, pointerWithin, useDraggable, useDroppable } from "@dnd-kit/core";
import type { CollisionDetection, DragEndEvent, DragOverEvent, DragStartEvent } from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import type { LocalServerState } from "@loft/domain/LocalServer";
import { Button } from "@loft/ui/button";
import { ConfirmDialog, DialogPresence } from "@loft/ui/dialogs";
import { Flying, inAColumn, useDragSensors, usePutOrder, useSorted } from "@loft/ui/dragging";
import { Note } from "@loft/ui/notes";
import { Spinner } from "@loft/ui/spinner";
import { Switch } from "@loft/ui/switch";
import { Tip } from "@loft/ui/Tip";
import { cn } from "@loft/ui/utils";
import {
  ChevronRightIcon,
  GripVerticalIcon,
  LaptopIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  ServerIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import type { CSSProperties, HTMLAttributes, ReactNode, Ref } from "react";

import type { Server } from "../src/address.ts";
import { orderedServers } from "../src/Kept.ts";
import type { ServerUsed } from "../src/Kept.ts";
import type { Problem } from "../src/ServerProblem.ts";
import { nameOf, tell } from "./problems.ts";

const PIN_DROP = "drop:pin";
const RECENT_DROP = "drop:recent";

const isDropZone = (id: string) => id === PIN_DROP || id === RECENT_DROP;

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
  const isPinned = currentPinned.includes(activeId);
  if (overId === PIN_DROP) {
    return isPinned ? undefined : [...currentPinned, activeId];
  }
  if (overId === RECENT_DROP) {
    return isPinned ? currentPinned.filter((server) => server !== activeId) : undefined;
  }
  const overIndex = currentPinned.findIndex((server) => server === overId);
  if (overIndex !== -1) {
    if (isPinned) {
      const fromIndex = currentPinned.indexOf(activeId);
      if (fromIndex === overIndex) {
        return undefined;
      }
      return currentPinned.toSpliced(fromIndex, 1).toSpliced(overIndex, 0, activeId);
    }
    return currentPinned.toSpliced(overIndex, 0, activeId);
  }
  // Dropped over an unpinned server row: unpin if currently pinned.
  return isPinned ? currentPinned.filter((server) => server !== activeId) : undefined;
}

const localStatusText = (state: LocalServerState["state"]): string => {
  switch (state) {
    case "running":
      return "Running on this computer";
    case "stopped":
      return "Stopped · Click to start";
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
  readonly isLocal: boolean;
  readonly isPinned: boolean;
  readonly isMostRecent: boolean;
  readonly localState: LocalServerState["state"];
  readonly isAsking: boolean;
  readonly isThisAsked: boolean;
  readonly isDragging: boolean;
  readonly setItem: Ref<HTMLLIElement>;
  readonly setHandle?: Ref<HTMLDivElement> | undefined;
  readonly style?: CSSProperties | undefined;
  readonly handleProps?: HTMLAttributes<HTMLElement> | undefined;
  readonly onConnect: () => void;
  readonly onTogglePin: () => void;
  readonly onRemove: () => void;
}

function ProfileRow({
  server,
  isLocal,
  isPinned,
  isMostRecent,
  localState,
  isAsking,
  isThisAsked,
  isDragging,
  setItem,
  setHandle,
  style,
  handleProps,
  onConnect,
  onTogglePin,
  onRemove,
}: RowProps) {
  const title = isLocal ? "This computer" : nameOf(server);
  const subtitle = isLocal ? localStatusText(localState) : isMostRecent ? "Last used" : "Saved server";
  const dotClass = isLocal
    ? localState === "running"
      ? "bg-success"
      : localState === "failing"
        ? "bg-destructive"
        : "bg-muted-foreground/50"
    : "bg-success/80";

  return (
    <li
      ref={setItem}
      style={style}
      data-server={server}
      data-pinned={isPinned ? "true" : "false"}
      className={cn(
        "group relative flex items-center gap-1 rounded-lg border bg-background/80 transition-[border-color,background-color,box-shadow] duration-150",
        "hover:border-foreground/20 hover:bg-card hover:shadow-xs",
        isDragging && "opacity-0",
      )}
    >
      <div
        ref={setHandle}
        {...handleProps}
        data-drag-handle=""
        aria-label={`Drag to ${isPinned ? "reorder or unpin" : "pin"} ${title}`}
        className="flex min-w-0 flex-1 cursor-grab items-center active:cursor-grabbing"
      >
        <span
          aria-hidden
          className="flex shrink-0 items-center ps-2 text-muted-foreground/45 transition-colors group-hover:text-muted-foreground"
        >
          <GripVerticalIcon className="size-3.5" />
        </span>
        <button
          type="button"
          disabled={isAsking}
          onClick={onConnect}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 py-2.5 ps-1.5 pe-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted/70 text-foreground">
            {isThisAsked ? (
              <Spinner size="sm" tone="muted" />
            ) : isLocal ? (
              <LaptopIcon aria-hidden className="size-4" />
            ) : (
              <ServerIcon aria-hidden className="size-4" />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", dotClass)} />
              <span className="truncate text-sm font-medium">{title}</span>
            </span>
            <span className="block truncate text-xs text-muted-foreground">{subtitle}</span>
          </span>
        </button>
      </div>
      <div className="flex shrink-0 items-center gap-0.5 pe-1.5">
        <Tip says={isPinned ? "Unpin" : "Pin to top"}>
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label={isPinned ? `Unpin ${title}` : `Pin ${title}`}
            disabled={isAsking}
            className={cn(
              "opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100",
              isPinned && "opacity-75",
            )}
            onClick={(event) => {
              event.stopPropagation();
              onTogglePin();
            }}
          >
            {isPinned ? <PinOffIcon className="size-3.5" /> : <PinIcon className="size-3.5" />}
          </Button>
        </Tip>
        <Tip says={isLocal ? "Remove Loft from this computer" : "Remove this server and sign out"}>
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label={`Remove ${isLocal ? "Loft from this computer" : nameOf(server)}`}
            disabled={isAsking}
            className="opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
            onClick={(event) => {
              event.stopPropagation();
              onRemove();
            }}
          >
            <XIcon className="size-3.5" />
          </Button>
        </Tip>
        <ChevronRightIcon aria-hidden className="size-3.5 text-muted-foreground/60" />
      </div>
    </li>
  );
}

function PinnedProfileRow(props: Omit<RowProps, "setItem" | "setHandle" | "style" | "handleProps">) {
  const { setItem, style, setHandle, listeners } = useSorted(props.server);
  return (
    <ProfileRow
      {...props}
      setItem={setItem}
      setHandle={setHandle}
      style={props.isDragging ? undefined : style}
      handleProps={listeners}
    />
  );
}

function RecentProfileRow(props: Omit<RowProps, "setItem" | "setHandle" | "style" | "handleProps" | "isDragging">) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: props.server });
  const { setNodeRef: setDropRef } = useDroppable({ id: props.server });
  return (
    <ProfileRow
      {...props}
      setItem={(node) => {
        setNodeRef(node);
        setDropRef(node);
      }}
      isDragging={isDragging}
      handleProps={listeners}
    />
  );
}

function PinnedSection({
  pinned,
  isDraggingUnpinned,
  overPin,
  children,
}: {
  readonly pinned: ReadonlyArray<Server>;
  readonly isDraggingUnpinned: boolean;
  readonly overPin: boolean;
  readonly children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: PIN_DROP });
  if (pinned.length > 0) {
    return (
      <section ref={setNodeRef} aria-label="Pinned servers" className="grid gap-1.5">
        <h2 className="flex items-center gap-1.5 px-1 text-xs font-medium text-muted-foreground">
          <PinIcon aria-hidden className="size-3" />
          Pinned
        </h2>
        <SortableContext items={[...pinned]} strategy={inAColumn}>
          <ul className="grid gap-1.5">{children}</ul>
        </SortableContext>
      </section>
    );
  }
  if (!isDraggingUnpinned) {
    return null;
  }
  return (
    <div
      ref={setNodeRef}
      data-pin-zone=""
      className={cn(
        "loft-stage-enter flex h-11 items-center justify-center gap-1.5 rounded-lg border border-dashed text-xs transition-colors",
        isOver || overPin ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground",
      )}
    >
      <PinIcon aria-hidden className="size-3.5" />
      Drop here to pin
    </div>
  );
}

function RecentSection({ hasPinned, children }: { readonly hasPinned: boolean; readonly children: ReactNode }) {
  const { setNodeRef } = useDroppable({ id: RECENT_DROP });
  return (
    <section ref={setNodeRef} aria-label="Recent servers" className="grid gap-1.5">
      {hasPinned && <h2 className="px-1 text-xs font-medium text-muted-foreground">Recent</h2>}
      <ul className="grid gap-1.5">{children}</ul>
    </section>
  );
}

/** Variant A Unified Stage profile picker: sorted by last used, with drag-and-drop pinning & reordering. */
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
  const [dragged, setDragged] = useState<Server>();
  const [overPin, setOverPin] = useState(false);
  const sensors = useDragSensors();
  const { shown: shownPinned, put } = usePutOrder(pinnedServers);
  const { pinned, unpinned } = orderedServers({ servers, pinnedServers: shownPinned, lastUsed });
  const mostRecent = servers[0];
  const isAsking = asked !== undefined;
  const told = failed === null || isAsking ? undefined : tell(failed.problem, failed.server);

  const serverOf = (id: string) => servers.find((server) => server === id);

  const commitPins = (next: ReadonlyArray<Server>) => {
    put(next);
    onPinChange(next);
  };

  const togglePin = (server: Server) => {
    const next = pinned.includes(server) ? pinned.filter((other) => other !== server) : [...pinned, server];
    commitPins(next);
  };

  const detect: CollisionDetection = (options) => {
    const inside = pointerWithin(options);
    if (inside.length > 0) {
      const concrete = inside.filter(({ id }) => !isDropZone(String(id)));
      if (concrete.length > 0) {
        return concrete;
      }
      const pinHit = inside.find(({ id }) => String(id) === PIN_DROP);
      return pinHit === undefined ? inside : [pinHit];
    }
    const hits = closestCenter(options);
    const pinHit = hits.find(({ id }) => String(id) === PIN_DROP);
    if (pinned.length === 0 && pinHit !== undefined && options.pointerCoordinates !== null) {
      const pinRect = options.droppableRects.get(PIN_DROP);
      if (pinRect !== undefined && options.pointerCoordinates.y <= pinRect.bottom + 8) {
        return [pinHit];
      }
    }
    const concrete = hits.filter(({ id }) => !isDropZone(String(id)));
    return concrete.length > 0 ? concrete : hits;
  };

  const onDragStart = ({ active }: DragStartEvent) => {
    setDragged(serverOf(String(active.id)));
    setOverPin(false);
  };

  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (over === null) {
      setOverPin(false);
      return;
    }
    const activeId = serverOf(String(active.id));
    if (activeId === undefined) {
      return;
    }
    const overId = String(over.id);
    setOverPin(overId === PIN_DROP || pinned.some((server) => server === overId));
    // Reorder/pin live as the pointer crosses sections so the empty place moves at once.
    const next = nextPinnedOrder(pinned, activeId, overId);
    if (next !== undefined) {
      put(next);
    }
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const activeId = serverOf(String(active.id));
    setDragged(undefined);
    setOverPin(false);
    if (activeId === undefined) {
      return;
    }
    if (over !== null) {
      const next = nextPinnedOrder(pinned, activeId, String(over.id));
      const finalPins = next ?? pinned;
      if (finalPins.join("\n") !== pinnedServers.join("\n")) {
        commitPins(finalPins);
      }
    } else if (pinned.join("\n") !== pinnedServers.join("\n")) {
      commitPins(pinned);
    }
  };

  const onDragCancel = () => {
    setDragged(undefined);
    setOverPin(false);
    put(pinnedServers);
  };

  const isDraggingUnpinned = dragged !== undefined && !pinned.includes(dragged);

  return (
    <main className="relative grid min-h-svh content-center justify-items-center p-6 pt-12">
      <div aria-hidden className="loft-drag-bar fixed inset-x-0 top-0 h-9" />
      <section className="loft-stage-enter grid w-full max-w-md gap-4 rounded-xl border bg-card p-6 shadow-sm">
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden
              className="flex size-7.5 shrink-0 items-center justify-center rounded-md bg-primary text-sm font-bold tracking-tight text-primary-foreground"
            >
              L
            </span>
            <div>
              <h1 className="text-base font-semibold tracking-tight">Open Loft</h1>
              <p className="text-xs text-muted-foreground">Choose a server · Drag to pin or reorder</p>
            </div>
          </div>
          <span className="rounded-full border bg-muted/50 px-2 py-0.5 text-xs text-muted-foreground">
            {servers.length} {servers.length === 1 ? "server" : "servers"}
          </span>
        </header>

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
          sensors={sensors}
          measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
          collisionDetection={detect}
          onDragStart={onDragStart}
          onDragOver={onDragOver}
          onDragEnd={onDragEnd}
          onDragCancel={onDragCancel}
        >
          <div className="grid gap-3">
            <PinnedSection pinned={pinned} isDraggingUnpinned={isDraggingUnpinned} overPin={overPin}>
              {pinned.map((server) => (
                <PinnedProfileRow
                  key={server}
                  server={server}
                  isLocal={server === local}
                  isPinned
                  isDragging={dragged === server}
                  isMostRecent={server === mostRecent}
                  localState={localState}
                  isAsking={isAsking}
                  isThisAsked={asked === server}
                  onConnect={() => {
                    onConnect(server, false);
                  }}
                  onTogglePin={() => {
                    togglePin(server);
                  }}
                  onRemove={() => {
                    if (server === local) {
                      setRemoving(true);
                    } else {
                      onForget(server);
                    }
                  }}
                />
              ))}
            </PinnedSection>

            {unpinned.length > 0 && (
              <RecentSection hasPinned={pinned.length > 0}>
                {unpinned.map((server) => (
                  <RecentProfileRow
                    key={server}
                    server={server}
                    isLocal={server === local}
                    isPinned={false}
                    isMostRecent={server === mostRecent}
                    localState={localState}
                    isAsking={isAsking}
                    isThisAsked={asked === server}
                    onConnect={() => {
                      onConnect(server, false);
                    }}
                    onTogglePin={() => {
                      togglePin(server);
                    }}
                    onRemove={() => {
                      if (server === local) {
                        setRemoving(true);
                      } else {
                        onForget(server);
                      }
                    }}
                  />
                ))}
              </RecentSection>
            )}
          </div>
          <Flying />
        </DndContext>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <div className="flex flex-wrap items-center gap-1">
            <Button variant="ghost-muted" size="sm" disabled={isAsking} onClick={onAddServer}>
              <PlusIcon aria-hidden className="size-3.5" />
              Connect server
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
      </section>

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
    </main>
  );
}
