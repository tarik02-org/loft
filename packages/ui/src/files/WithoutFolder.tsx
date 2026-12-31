import type { Environment } from "@loft/domain/Environment";
import { Button } from "#/base/button.tsx";
import { MenuButton } from "#/base/ContextMenu.tsx";
import type { MenuEntry } from "#/base/ContextMenu.tsx";
import { EllipsisIcon, ServerIcon } from "lucide-react";

interface WithoutFolderProps {
  readonly environment: Pick<Environment, "name">;
  readonly onChoose: () => void;
  /** What else can be done there. */
  readonly entries: ReadonlyArray<MenuEntry>;
}

/** An environment that the project has no folder in yet. */
export const WithoutFolder = ({ environment: { name }, onChoose, entries }: WithoutFolderProps) => (
  <div className="flex h-8 shrink-0 items-center gap-2 border-b ps-3 pe-1.5 max-md:h-12 max-md:pe-0.5">
    <ServerIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
    <span className="min-w-0 flex-1 truncate">{name}</span>
    <Button
      size="xs"
      variant="ghost-muted"
      className="max-md:h-11"
      aria-label={`Choose a folder on ${name}`}
      onClick={onChoose}
    >
      Choose a folder…
    </Button>
    <MenuButton
      entries={entries}
      render={
        <Button size="icon-xs" variant="ghost-muted" className="max-md:size-11" aria-label={`More for ${name}`} />
      }
    >
      <EllipsisIcon />
    </MenuButton>
  </div>
);
