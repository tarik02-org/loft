import { settingsParts } from "@loft/domain/SettingsPart";
import type { ShellLocalServer } from "@loft/domain/Shell";
import { Button } from "@loft/ui/button";
import { Menu, MenuItem, MenuItemLabel, MenuPopup, MenuSeparator, MenuTrigger } from "@loft/ui/menu";
import { Note } from "@loft/ui/notes";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { Switch } from "@loft/ui/switch";
import { Tip } from "@loft/ui/Tip";
import { EllipsisIcon, GlobeIcon, LaptopIcon, PinIcon, PlusIcon, TerminalIcon, Trash2Icon } from "lucide-react";

import { LocalServerState } from "#/components/frame/LocalServerState.tsx";
import type { OwnPage } from "#/components/frame/page.ts";
import { host } from "#/host/here.ts";
import { useDesktop } from "#/host/useDesktop.ts";

const PARTS = settingsParts({
  local: { title: "This computer", words: "local server service start stop restart uninstall remove log" },
  servers: { title: "Saved servers", words: "profiles switch server launch picker startup add open" },
});

function Location({ title, value }: { readonly title: string; readonly value: string | null }) {
  if (value === null) {
    return null;
  }

  return (
    <>
      <dt>{title}</dt>
      <Tip whenCut says={value}>
        <dd className="truncate font-mono">{value}</dd>
      </Tip>
    </>
  );
}

function LocalControls({ local, canOpen }: { readonly local: ShellLocalServer; readonly canOpen: boolean }) {
  const desktop = host.desktop;
  if (desktop === undefined) {
    return null;
  }

  if (local.state === "none") {
    return (
      <Button size="sm" onClick={() => desktop.localAction("open")}>
        Use this computer…
      </Button>
    );
  }

  const isRunning = local.state === "running";

  return (
    <>
      {canOpen && (
        <Button size="sm" variant="outline" onClick={() => desktop.localAction("open")}>
          Open
        </Button>
      )}
      <Button size="sm" variant="outline" onClick={() => desktop.localAction(isRunning ? "stop" : "start")}>
        {isRunning ? "Stop" : "Start"}
      </Button>
      {isRunning && (
        <Button size="sm" variant="outline" onClick={() => desktop.localAction("restart")}>
          Restart
        </Button>
      )}
      <Menu>
        <MenuTrigger render={<Button size="icon-sm" variant="ghost-muted" aria-label="More local server actions" />}>
          <EllipsisIcon aria-hidden />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem onClick={() => desktop.localAction("log")}>
            <TerminalIcon aria-hidden />
            <MenuItemLabel>Show log</MenuItemLabel>
          </MenuItem>
          <MenuSeparator />
          <MenuItem variant="destructive" onClick={() => desktop.localAction("remove")}>
            <Trash2Icon aria-hidden />
            <MenuItemLabel>Remove…</MenuItemLabel>
          </MenuItem>
        </MenuPopup>
      </Menu>
    </>
  );
}

function DesktopSettings() {
  const desktop = useDesktop();
  if (desktop === undefined) {
    return null;
  }

  const { local, servers, askOnLaunch } = desktop;

  return (
    <>
      {local.isAvailable && (
        <SettingsSection {...PARTS.local}>
          <SettingsRow
            id={null}
            title="Loft server"
            icon={LaptopIcon}
            description={<LocalServerState state={local.state} />}
            words="version address data folder"
            control={<LocalControls local={local} canOpen={!servers.some((server) => server.isLocal)} />}
          >
            {local.state !== "none" && (
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 pt-2 text-xs text-muted-foreground empty:hidden">
                {local.version !== null && (
                  <>
                    <dt>Version</dt>
                    <dd>{local.version}</dd>
                  </>
                )}
                <Location title="Address" value={local.address} />
                <Location title="Data folder" value={local.data} />
              </dl>
            )}
            {local.problem !== null && <Note tone="warning">{local.problem}</Note>}
          </SettingsRow>
        </SettingsSection>
      )}

      <SettingsSection
        {...PARTS.servers}
        action={
          host.askForServer !== undefined && (
            <Button variant="outline" size="sm" onClick={host.askForServer}>
              <PlusIcon aria-hidden />
              Open another server…
            </Button>
          )
        }
      >
        {servers.map((server) => (
          <SettingsRow
            key={server.origin}
            id={null}
            title={server.name}
            icon={server.isLocal ? LaptopIcon : GlobeIcon}
            state={
              <>
                {server.isPinned && <PinIcon aria-label="Pinned" className="size-3.5 text-muted-foreground" />}
                {server.isCurrent && <span className="text-xs text-muted-foreground">Active</span>}
              </>
            }
            control={
              !server.isCurrent && (
                <Button variant="outline" size="sm" onClick={() => host.desktop?.switchServer(server.origin)}>
                  Switch
                </Button>
              )
            }
          />
        ))}
        {servers.length > 1 && (
          <SettingsRow
            id="ask-on-launch"
            title="Ask which server to open on launch"
            control={
              <Switch
                aria-label="Ask which server to open on launch"
                checked={askOnLaunch}
                onCheckedChange={(checked) => host.desktop?.setAskOnLaunch(checked)}
              />
            }
          />
        )}
      </SettingsSection>
    </>
  );
}

export const desktopPage: OwnPage = {
  name: "desktop",
  title: "Desktop app",
  icon: LaptopIcon,
  words: "desktop local this computer server switch uninstall remove startup picker",
  parts: [PARTS.local, PARTS.servers],
  body: DesktopSettings,
};
