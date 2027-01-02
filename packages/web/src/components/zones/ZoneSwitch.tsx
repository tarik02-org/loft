import { ButtonDot } from "@loft/ui/ButtonDot";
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
import {
  CheckIcon,
  ChevronDownIcon,
  GlobeIcon,
  LaptopIcon,
  PinIcon,
  PlusIcon,
  PowerIcon,
  SettingsIcon,
  TerminalIcon,
} from "lucide-react";
import type { RefObject } from "react";

import { LocalServerDot, LocalServerState } from "#/components/frame/LocalServerState.tsx";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { AppMenus } from "#/components/menu/MenuParts.tsx";
import { useAppMenu } from "#/components/menu/useAppMenu.ts";
import { useZoneChoice } from "#/components/zones/useZoneChoice.ts";
import { host } from "#/host/here.ts";
import { useDesktop } from "#/host/useDesktop.ts";

const WORD = "truncate text-lg font-semibold tracking-tight";
/** No zone has an ID like it. */
const ALL = "";

interface ZoneSwitchProps {
  /** Where its menu opens while the word is out of sight. */
  readonly anchor: RefObject<HTMLElement | null> | undefined;
}

/**
 * The word at the top of the sidebar, with the menu of the app. Switches zones when several exist, and in the desktop app
 * also switches saved servers and controls Loft on this computer in-window.
 */
export function ZoneSwitch({ anchor }: ZoneSwitchProps) {
  const { zones, shown, waitingIn, isAskedElsewhere, show } = useZoneChoice();
  const openSettings = useOpenSettings();
  const desktop = useDesktop();
  const { isDrawn, isOpen, menus, trigger, onOpenChange, onChoose, finalFocus } = useAppMenu();

  const hasDesktopMenu = desktop !== undefined && host.desktop !== undefined;
  if (zones.length === 0 && !hasDesktopMenu && !isDrawn) {
    return <span className={WORD}>Loft</span>;
  }

  const currentServer = desktop?.servers.find(({ isCurrent }) => isCurrent);
  const serverHint =
    currentServer === undefined
      ? undefined
      : currentServer.isLocal
        ? "Local"
        : (currentServer.name.split(".")[0] ?? currentServer.name);
  const isLocalRunning = desktop?.local.state === "running";

  const label =
    zones.length > 0
      ? `Zone: ${shown?.name ?? "All"}`
      : `Loft${currentServer === undefined ? "" : ` — ${currentServer.name}`}`;

  return (
    <>
      <Menu open={isOpen} onOpenChange={onOpenChange}>
        <Tip whenCut says={shown?.name ?? currentServer?.name ?? "Loft"}>
          <MenuTrigger
            ref={trigger}
            aria-label={isAskedElsewhere ? `${label}. An agent needs you in another one` : label}
            className="relative -ms-1.5 flex min-w-0 cursor-pointer items-center gap-1.5 rounded-(--control-radius) px-1.5 outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-sidebar-row-active"
          >
            {currentServer?.isLocal && desktop !== undefined && <LocalServerDot state={desktop.local.state} />}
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
        <MenuPopup align="start" className="min-w-64" anchor={anchor} finalFocus={finalFocus}>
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
                    {server.isLocal ? <LaptopIcon aria-hidden /> : <GlobeIcon aria-hidden />}
                    <MenuItemLabel>{server.name}</MenuItemLabel>
                    {server.isPinned && <PinIcon aria-label="Pinned" className="size-3" />}
                    {server.isLocal && desktop.local.isAvailable && <LocalServerState state={desktop.local.state} />}
                    {server.isCurrent && <CheckIcon aria-label="Active" className="ms-auto" />}
                  </MenuItem>
                ))}
                {desktop.local.isAvailable && !desktop.servers.some((server) => server.isLocal) && (
                  <MenuItem onClick={() => host.desktop?.localAction("open")}>
                    <LaptopIcon aria-hidden />
                    {desktop.local.state === "none" ? (
                      <MenuItemLabel>Use this computer…</MenuItemLabel>
                    ) : (
                      <>
                        <MenuItemLabel>This computer</MenuItemLabel>
                        <LocalServerState state={desktop.local.state} />
                      </>
                    )}
                  </MenuItem>
                )}
                {host.askForServer !== undefined && (
                  <MenuItem onClick={host.askForServer}>
                    <PlusIcon aria-hidden />
                    <MenuItemLabel>Open another server…</MenuItemLabel>
                  </MenuItem>
                )}
              </MenuGroup>

              <MenuSeparator />
              {desktop.local.isAvailable && desktop.local.state !== "none" && (
                <>
                  <MenuItem onClick={() => host.desktop?.localAction(isLocalRunning ? "stop" : "start")}>
                    <PowerIcon aria-hidden />
                    <MenuItemLabel>{isLocalRunning ? "Stop local server" : "Start local server"}</MenuItemLabel>
                  </MenuItem>
                  <MenuItem onClick={() => host.desktop?.localAction("log")}>
                    <TerminalIcon aria-hidden />
                    <MenuItemLabel>Show log</MenuItemLabel>
                  </MenuItem>
                </>
              )}
              <MenuItem onClick={() => openSettings("desktop")}>
                <SettingsIcon aria-hidden />
                <MenuItemLabel>Desktop settings…</MenuItemLabel>
              </MenuItem>
            </>
          )}
          {isDrawn && (zones.length > 0 || hasDesktopMenu) && <MenuSeparator />}
          {isDrawn && <AppMenus menus={menus} onChoose={onChoose} />}
        </MenuPopup>
      </Menu>
    </>
  );
}
