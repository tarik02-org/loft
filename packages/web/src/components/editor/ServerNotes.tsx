import { Spinner } from "@loft/ui/spinner";
import { cn } from "@loft/ui/utils";
import { PlugIcon } from "lucide-react";

import type { ServerNote } from "@loft/client/message/serverSkills";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { calledServer } from "@loft/client/connection/serverTitles";

interface ServerNotesProps {
  readonly notes: ReadonlyArray<ServerNote>;
  readonly isBelowOthers: boolean;
}

/** Below the skills that are offered: MCP servers that are still asked, or that gave none. */
export function ServerNotes({ notes, isBelowOthers }: ServerNotesProps) {
  const openSettings = useOpenSettings();
  return (
    <div className={cn("text-xs text-muted-foreground", isBelowOthers && "mt-1 border-t border-border/60 pt-1")}>
      {notes.map(({ server, text }) =>
        text === undefined ? (
          <div
            key={server}
            role="status"
            aria-label={`Loading skills from ${calledServer(server)}`}
            className="flex h-7 items-center gap-2 px-2.5"
          >
            <span className="flex size-4 shrink-0 items-center justify-center">
              <Spinner size="sm" tone="muted" aria-label={`Loading skills from ${calledServer(server)}`} />
            </span>
            {calledServer(server)}
          </div>
        ) : (
          <button
            key={server}
            type="button"
            tabIndex={-1}
            className="flex min-h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1 text-start hover:bg-accent"
            // The field keeps the focus, unless the settings open.
            onMouseDown={(event) => {
              event.preventDefault();
            }}
            onClick={() => {
              openSettings("mcp", server);
            }}
          >
            <PlugIcon className="size-4 shrink-0 text-icon-muted" />
            <span className="min-w-0 flex-1 wrap-anywhere">
              {calledServer(server)}: {text}
            </span>
          </button>
        ),
      )}
    </div>
  );
}
