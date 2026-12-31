import { ButtonDot } from "@loft/ui/ButtonDot";
import { Button } from "@loft/ui/button";
import { ConfirmDialog, DialogPresence } from "@loft/ui/dialogs";
import {
  Menu,
  MenuGroup,
  MenuItem,
  MenuItemDetail,
  MenuItemLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@loft/ui/menu";
import { Tip } from "@loft/ui/Tip";
import { cn } from "@loft/ui/utils";
import {
  CheckIcon,
  ChevronDownIcon,
  LaptopIcon,
  PinIcon,
  PlusIcon,
  PowerIcon,
  RefreshCwIcon,
  TerminalIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { useZoneChoice } from "#/components/zones/useZoneChoice.ts";
import { host } from "#/host/here.ts";
import { useDesktop } from "#/host/useDesktop.ts";

const WORD = "truncate text-lg font-semibold tracking-tight";
/** No zone has an ID like it. */
const ALL = "";

const LOCAL_STATE_LABEL = {
  running: "Running",
  stopped: "Stopped",
  starting: "Starting",
  failing: "Problem",
  none: "Not installed",
} as const;

/**
 * The word at the top of the sidebar. Switches zones when several exist, and in the desktop app also switches saved
 * servers and controls Loft on this computer in-window.
 */
export function ZoneSwitch() {
  const { zones, shown, waitingIn, isAskedElsewhere, show } = useZoneChoice();
  const openSettings = useOpenSettings();
  const desktop = useDesktop();
  const [removingLocal, setRemovingLocal] = useState(false);

  const hasDesktopMenu = desktop !== undefined && host.desktop !== undefined;
  if (zones.length === 0 && !hasDesktopMenu) {
    return <span className={WORD}>Loft</span>;
  }

  const currentServer = desktop?.servers.find(({ isCurrent }) => isCurrent);
  const serverHint =
    currentServer === undefined
      ? undefined
      : currentServer.isLocal
        ? "Local"
        : (currentServer.name.split(".")[0] ?? currentServer.name);
  const isLocalInstalled = desktop !== undefined && desktop.local.state !== "none";
  const isLocalRunning = desktop?.local.state === "running";
  const localDotClass =
    desktop === undefined
      ? undefined
      : currentServer?.isLocal
        ? isLocalRunning
          ? "bg-success"
          : desktop.local.state === "failing"
            ? "bg-destructive"
            : "bg-muted-foreground/60"
        : "bg-success";

  const label =
    zones.length > 0
      ? `Zone: ${shown?.name ?? "All"}`
      : `Loft${currentServer === undefined ? "" : ` — ${currentServer.name}`}`;

  return (
    <>
      <Menu>
        <Tip whenCut says={shown?.name ?? currentServer?.name ?? "Loft"}>
          <MenuTrigger
            aria-label={isAskedElsewhere ? `${label}. An agent needs you in another one` : label}
            className="relative -ms-1.5 flex min-w-0 cursor-pointer items-center gap-1.5 rounded-(--control-radius) px-1.5 outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-sidebar-row-active"
          >
            {localDotClass !== undefined && (
              <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", localDotClass)} />
            )}
            <span className={WORD}>{shown?.name ?? "Loft"}</span>
            {serverHint !== undefined && (
              <span className="hidden truncate text-xs font-normal text-sidebar-muted-foreground @min-[9rem]:inline">
                · {serverHint}
              </span>
            )}
            <ChevronDownIcon aria-hidden className="hidden size-3.5 shrink-0 text-icon-muted @min-[6rem]:block" />
            {isAskedElsewhere && <ButtonDot tone="asks" />}
          </MenuTrigger>
        </Tip>
        <MenuPopup align="start" className="min-w-64">
          {zones.length > 0 && (
            <>
              <MenuGroup heading="Zones">
                <MenuRadioGroup
                  value={shown?.id ?? ALL}
                  onValueChange={(next: string) => {
                    show(zones.find(({ id }) => id === next));
                  }}
                >
                  <MenuRadioItem value={ALL} closeOnClick>
                    <MenuItemLabel>All</MenuItemLabel>
                  </MenuRadioItem>
                  {zones.map((zone) => {
                    const count = waitingIn(zone);
                    return (
                      <MenuRadioItem
                        key={zone.id}
                        value={zone.id}
                        closeOnClick
                        aria-label={count === 0 ? zone.name : `${zone.name}, ${count} waiting for you`}
                      >
                        <span className="flex items-center gap-2">
                          <MenuItemLabel>{zone.name}</MenuItemLabel>
                          {count > 0 && <MenuItemDetail>{count}</MenuItemDetail>}
                        </span>
                      </MenuRadioItem>
                    );
                  })}
                </MenuRadioGroup>
                <MenuItem
                  onClick={() => {
                    openSettings("zones");
                  }}
                >
                  <MenuItemLabel>Zones…</MenuItemLabel>
                </MenuItem>
              </MenuGroup>
              {hasDesktopMenu && <MenuSeparator />}
            </>
          )}

          {hasDesktopMenu && (
            <>
              <MenuGroup heading="Servers">
                {desktop.servers.map((server) => (
                  <MenuItem
                    key={server.origin}
                    onClick={() => {
                      if (!server.isCurrent) {
                        host.desktop?.switchServer(server.origin);
                      }
                    }}
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      <span
                        aria-hidden
                        className={cn(
                          "size-1.5 shrink-0 rounded-full",
                          server.isLocal
                            ? isLocalRunning
                              ? "bg-success"
                              : desktop.local.state === "failing"
                                ? "bg-destructive"
                                : "bg-muted-foreground/50"
                            : "bg-success/80",
                        )}
                      />
                      <MenuItemLabel>{server.name}</MenuItemLabel>
                      {server.isPinned && <PinIcon aria-hidden className="size-3 shrink-0 text-muted-foreground/70" />}
                      {server.isCurrent && <CheckIcon aria-hidden className="ms-auto size-3.5 shrink-0 text-primary" />}
                    </span>
                  </MenuItem>
                ))}
                {host.askForServer !== undefined && (
                  <MenuItem onClick={host.askForServer}>
                    <PlusIcon aria-hidden className="me-1.5 size-3.5 text-muted-foreground" />
                    <MenuItemLabel>Open another server…</MenuItemLabel>
                  </MenuItem>
                )}
              </MenuGroup>

              {desktop.local.isAvailable && (
                <>
                  <MenuSeparator />
                  <div className="mx-1 my-1 grid gap-2 rounded-md border bg-background/70 p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                        <LaptopIcon aria-hidden className="size-3.5 text-muted-foreground" />
                        This computer
                      </span>
                      <span
                        className={cn(
                          "rounded-full px-1.5 py-0.5 text-2xs font-medium",
                          isLocalRunning
                            ? "bg-success/15 text-success"
                            : desktop.local.state === "failing"
                              ? "bg-destructive/15 text-destructive"
                              : "bg-muted text-muted-foreground",
                        )}
                      >
                        {LOCAL_STATE_LABEL[desktop.local.state]}
                      </span>
                    </div>
                    {isLocalInstalled ? (
                      <div className="flex flex-wrap items-center gap-1">
                        <Button
                          variant="outline"
                          size="xs"
                          className="flex-1"
                          onClick={() => {
                            host.desktop?.localAction(isLocalRunning ? "stop" : "start");
                          }}
                        >
                          <PowerIcon aria-hidden className="size-3" />
                          {isLocalRunning ? "Stop" : "Start"}
                        </Button>
                        {isLocalRunning && (
                          <Tip says="Restart local server">
                            <Button
                              variant="outline"
                              size="icon-xs"
                              aria-label="Restart local server"
                              onClick={() => {
                                host.desktop?.localAction("restart");
                              }}
                            >
                              <RefreshCwIcon className="size-3" />
                            </Button>
                          </Tip>
                        )}
                        <Tip says="Show log">
                          <Button
                            variant="outline"
                            size="icon-xs"
                            aria-label="Show local server log"
                            onClick={() => {
                              host.desktop?.localAction("log");
                            }}
                          >
                            <TerminalIcon className="size-3" />
                          </Button>
                        </Tip>
                        <Button
                          variant="outline"
                          size="xs"
                          className="border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => {
                            setRemovingLocal(true);
                          }}
                        >
                          <Trash2Icon aria-hidden className="size-3" />
                          Remove
                        </Button>
                      </div>
                    ) : (
                      <Button
                        size="xs"
                        onClick={() => {
                          host.desktop?.localAction("open");
                        }}
                      >
                        Use this computer…
                      </Button>
                    )}
                  </div>
                  <MenuItem
                    onClick={() => {
                      openSettings("desktop");
                    }}
                  >
                    <MenuItemLabel>Desktop settings…</MenuItemLabel>
                  </MenuItem>
                </>
              )}
            </>
          )}
        </MenuPopup>
      </Menu>

      <DialogPresence>
        {removingLocal ? (
          <ConfirmDialog
            title="Remove Loft from this computer?"
            description="Loft stops, and running agents with it. Your threads, settings and credentials stay on this computer, and are back if you use Loft here again."
            action="Remove"
            onConfirm={() => {
              host.desktop?.localAction("remove");
              return Promise.resolve();
            }}
            onClose={() => {
              setRemovingLocal(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </>
  );
}
