import type { PluginId } from "@loft/domain/Plugin";
import type { MarkedThing } from "@loft/plugin/web/Listed";
import { MenuButton } from "@loft/ui/ContextMenu";
import { Button } from "@loft/ui/button";
import { cn } from "@loft/ui/utils";
import { useContext } from "react";

import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { TimelineContext } from "#/components/timeline/context.ts";
import { useMessageMarks } from "#/components/timeline/passages.ts";
import type { ListedMark } from "#/components/timeline/passages.ts";
import { useThreadId } from "@loft/client/thread/longParts";

interface MessageMarksProps {
  readonly position: number;
  readonly className?: string;
}

/** Says what else there is from a message, such as what was remembered, and leads to it. */
export function MessageMarks({ position, className }: MessageMarksProps) {
  const threadId = useThreadId();
  return useMessageMarks().map(({ plugin, key, thing }) => (
    <PluginBoundary key={key} plugin={plugin} instead={null}>
      <thing.Things threadId={threadId} position={position}>
        {(things) => <MarkButton plugin={plugin} mark={thing} things={things} className={className} />}
      </thing.Things>
    </PluginBoundary>
  ));
}

interface MarkButtonProps {
  readonly plugin: PluginId;
  readonly mark: ListedMark["thing"];
  readonly things: ReadonlyArray<MarkedThing>;
  readonly className?: string | undefined;
}

function MarkButton({ plugin, mark: { title, icon: Icon }, things, className }: MarkButtonProps) {
  const { openMarked } = useContext(TimelineContext);
  const [only, ...others] = things;
  if (only === undefined) {
    return null;
  }
  const names = things.map(({ name }) => name).join(", ");
  const look = {
    size: "icon-xs",
    variant: "ghost-muted",
    className: cn("shrink-0", className),
    "aria-label": `${title} from this: ${names}`,
    title: `${title}: ${names}`,
  } as const;
  const icon = <Icon className="size-3" />;
  return others.length === 0 ? (
    <Button
      {...look}
      onClick={() => {
        openMarked(plugin, only.id);
      }}
    >
      {icon}
    </Button>
  ) : (
    <MenuButton
      render={<Button {...look} />}
      entries={things.map(({ id, name }) => ({
        label: name,
        onSelect: () => {
          openMarked(plugin, id);
        },
      }))}
    >
      {icon}
    </MenuButton>
  );
}
