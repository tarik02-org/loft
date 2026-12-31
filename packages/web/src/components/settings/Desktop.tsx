import { settingsParts } from "@loft/domain/SettingsPart";
import { Button } from "@loft/ui/button";
import { ConfirmDialog, DialogPresence } from "@loft/ui/dialogs";
import { Note } from "@loft/ui/notes";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { Switch } from "@loft/ui/switch";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { cn } from "@loft/ui/utils";
import { LaptopIcon, PinIcon, PlusIcon, PowerIcon, RefreshCwIcon, TerminalIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import type { OwnPage } from "#/components/frame/page.ts";
import { host } from "#/host/here.ts";
import { useDesktop } from "#/host/useDesktop.ts";

const PARTS = settingsParts({
  local: { title: "This computer", words: "local server service start stop restart uninstall remove log" },
  servers: { title: "Saved servers", words: "profiles switch server launch picker startup" },
});

const STATE_WORDS = {
  running: "Running",
  stopped: "Stopped",
  starting: "Starting…",
  failing: "Not running",
  none: "Not installed",
} as const;

/** Desktop app settings: manage Loft on this computer, switch saved servers, and configure startup picker. */
function DesktopSettings() {
  const isSearched = useIsSearched();
  const desktop = useDesktop();
  const [removing, setRemoving] = useState(false);

  if (isSearched) {
    return (
      <>
        <SettingsSection id={null} title="This computer">
          <SettingsRow {...PARTS.local} />
        </SettingsSection>
        <SettingsSection id={null} title="Saved servers">
          <SettingsRow {...PARTS.servers} />
        </SettingsSection>
      </>
    );
  }

  if (desktop === undefined || host.desktop === undefined) {
    return (
      <p className="text-sm text-muted-foreground">
        Desktop server settings are only available in the Loft desktop app.
      </p>
    );
  }

  const { local, servers, askOnLaunch } = desktop;
  const isInstalled = local.state !== "none";
  const isRunning = local.state === "running";
  const currentServer = servers.find(({ isCurrent }) => isCurrent);

  return (
    <>
      {local.isAvailable && (
        <SettingsSection {...PARTS.local}>
          <div className="grid gap-3 rounded-lg border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <LaptopIcon aria-hidden className="size-4 text-muted-foreground" />
                <span className="text-sm font-medium">Loft on this computer</span>
              </div>
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-xs font-medium",
                  isRunning
                    ? "bg-success/15 text-success"
                    : local.state === "failing"
                      ? "bg-destructive/15 text-destructive"
                      : "bg-muted text-muted-foreground",
                )}
              >
                {STATE_WORDS[local.state]}
              </span>
            </div>

            {isInstalled && (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
                {local.version !== null && (
                  <>
                    <dt className="text-muted-foreground">Version</dt>
                    <dd className="font-mono">{local.version}</dd>
                  </>
                )}
                {local.address !== null && (
                  <>
                    <dt className="text-muted-foreground">Address</dt>
                    <dd className="font-mono">{local.address}</dd>
                  </>
                )}
                {local.data !== null && (
                  <>
                    <dt className="text-muted-foreground">Data folder</dt>
                    <dd className="break-all font-mono">{local.data}</dd>
                  </>
                )}
              </dl>
            )}

            {local.problem !== null && <Note tone="warning">{local.problem}</Note>}

            <div className="flex flex-wrap items-center gap-2 border-t pt-3">
              {!isInstalled ? (
                <Button
                  size="sm"
                  onClick={() => {
                    host.desktop?.localAction("open");
                  }}
                >
                  <LaptopIcon aria-hidden className="size-3.5" />
                  Use this computer
                </Button>
              ) : (
                <>
                  {currentServer?.isLocal !== true && (
                    <Button
                      size="sm"
                      onClick={() => {
                        host.desktop?.localAction("open");
                      }}
                    >
                      Open This computer
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      host.desktop?.localAction(isRunning ? "stop" : "start");
                    }}
                  >
                    <PowerIcon aria-hidden className="size-3.5" />
                    {isRunning ? "Stop" : "Start"}
                  </Button>
                  {isRunning && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        host.desktop?.localAction("restart");
                      }}
                    >
                      <RefreshCwIcon aria-hidden className="size-3.5" />
                      Restart
                    </Button>
                  )}
                  <Button
                    variant="ghost-muted"
                    size="sm"
                    onClick={() => {
                      host.desktop?.localAction("log");
                    }}
                  >
                    <TerminalIcon aria-hidden className="size-3.5" />
                    Show log
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="ms-auto border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => {
                      setRemoving(true);
                    }}
                  >
                    <Trash2Icon aria-hidden className="size-3.5" />
                    Remove…
                  </Button>
                </>
              )}
            </div>
          </div>
        </SettingsSection>
      )}

      <SettingsSection {...PARTS.servers}>
        {servers.length > 1 && (
          <SettingsRow
            id="ask-on-launch"
            title="Show server picker on launch"
            description="Ask which server to open when starting the desktop app with several saved servers."
            control={
              <Switch
                checked={askOnLaunch}
                onCheckedChange={(checked) => {
                  host.desktop?.setAskOnLaunch(checked);
                }}
              />
            }
          />
        )}
        <div className="grid gap-1.5">
          {servers.map((server) => (
            <div
              key={server.origin}
              className="flex items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2"
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate text-sm font-medium">{server.name}</span>
                {server.isPinned && <PinIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />}
                {server.isCurrent && (
                  <span className="rounded-full bg-success/15 px-1.5 py-0.5 text-2xs font-medium text-success">
                    Active
                  </span>
                )}
              </div>
              {!server.isCurrent && (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => {
                    host.desktop?.switchServer(server.origin);
                  }}
                >
                  Switch
                </Button>
              )}
            </div>
          ))}
        </div>
        {host.askForServer !== undefined && (
          <div>
            <Button variant="outline" size="sm" onClick={host.askForServer}>
              <PlusIcon aria-hidden className="size-3.5" />
              Open another server…
            </Button>
          </div>
        )}
      </SettingsSection>

      <DialogPresence>
        {removing ? (
          <ConfirmDialog
            title="Remove Loft from this computer?"
            description="Loft stops, and running agents with it. Your threads, settings and credentials stay on this computer, and are back if you use Loft here again."
            action="Remove"
            onConfirm={() => {
              host.desktop?.localAction("remove");
              return Promise.resolve();
            }}
            onClose={() => {
              setRemoving(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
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
