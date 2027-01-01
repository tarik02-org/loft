import { cn } from "@loft/ui/utils";
import { GitPullRequestIcon, BotIcon } from "lucide-react";

import { Marker } from "#/components/sidebar/marks.tsx";

import { Places } from "./Equipment.tsx";
import { RowContent } from "./RowContent.tsx";
import type { Layout, Surface } from "./layout.ts";

export function RowPreview({ layout, surface }: { readonly layout: Layout; readonly surface: Surface }) {
  const common = { layout, surface };
  const model = <BotIcon className="size-3.5 shrink-0" />;

  return (
    <div
      className={cn(
        "mx-auto w-full divide-y divide-edge overflow-hidden rounded-lg border border-edge text-sm *:flex *:items-center *:px-2",
        surface === "desktop"
          ? "max-w-72 bg-sidebar text-sidebar-muted-foreground *:min-h-8 *:py-1"
          : "max-w-85 bg-background text-muted-foreground *:min-h-14 *:py-2",
      )}
    >
      <div>
        <RowContent
          {...common}
          title="Add keyboard shortcuts for switching tabs"
          time="2m"
          status={<Marker mark="running" />}
          pullRequest={
            <span className="flex shrink-0 items-center gap-1 text-success-foreground">
              <GitPullRequestIcon className="size-3.5" />
              #42
            </span>
          }
          environment={(compact) => (
            <Places compact={compact} names={[]} sandboxes={[{ name: "sandbox", cpus: 2, memoryMb: 4096 }]} />
          )}
          model={model}
          zone="Work"
        />
      </div>

      <div>
        <RowContent
          {...common}
          isProject
          title="Release notes"
          status={<Marker mark="unread" />}
          isPressing
          time="9m"
          threads={3}
          zone="Work"
        />
      </div>

      <div>
        <RowContent
          {...common}
          title="Retry the import"
          status={<Marker mark="failedRunning" />}
          time="1h"
          outcome={<span className="min-w-0 truncate text-destructive-foreground">The last turn failed</span>}
          subagents={1}
          environment={(compact) => <Places compact={compact} names={["harbor"]} sandboxes={[]} />}
          model={model}
          zone="Home"
        />
      </div>
    </div>
  );
}
