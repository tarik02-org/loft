import type { Crumb } from "@loft/client/folders/folderBrowsing";
import { SearchGroupLabel } from "@loft/ui/SearchList";
import { Button } from "@loft/ui/button";
import { cn } from "@loft/ui/utils";
import { ArrowUpIcon } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";

// What a list of folders has that is walked through, wherever these are.

/** The field keeps the focus, whatever is pressed. */
export const keepFocus = (event: MouseEvent) => {
  event.preventDefault();
};

interface CrumbsProps {
  readonly crumbs: ReadonlyArray<Crumb>;
  /** Nothing at the top. */
  readonly above: string | undefined;
  readonly onGo: (path: string) => void;
}

/** Where one is, and the way back up. */
export const Crumbs = ({ crumbs, above, onGo }: CrumbsProps) => (
  <nav aria-label="Where you are" className="flex shrink-0 items-center gap-1 px-2 pt-1.5">
    <Button
      size="icon-xs"
      variant="ghost-muted"
      tabIndex={-1}
      aria-label="Up"
      title="Up (Backspace)"
      disabled={above === undefined}
      onMouseDown={keepFocus}
      onClick={() => {
        if (above !== undefined) {
          onGo(above);
        }
      }}
    >
      <ArrowUpIcon />
    </Button>
    {/* Of a long path the end is in sight. */}
    <ol className="flex min-w-0 flex-1 flex-row-reverse justify-end overflow-x-auto overflow-y-hidden text-xs text-muted-foreground bars-none">
      {crumbs.toReversed().map((crumb, index) => (
        <li key={crumb.path} className="flex shrink-0 items-center">
          <button
            type="button"
            tabIndex={-1}
            aria-current={index === 0 ? "location" : undefined}
            className={cn(
              "cursor-pointer rounded-sm px-1 py-0.5 whitespace-nowrap outline-none hover:bg-accent hover:text-foreground",
              index === 0 && "text-foreground",
            )}
            onMouseDown={keepFocus}
            onClick={() => {
              onGo(crumb.path);
            }}
          >
            {crumb.name}
          </button>
          {index > 0 && <span aria-hidden>{crumb.name.endsWith("/") ? "" : "/"}</span>}
        </li>
      ))}
    </ol>
  </nav>
);

export const GroupLabel = ({ children }: { readonly children: ReactNode }) => (
  <SearchGroupLabel className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">{children}</SearchGroupLabel>
);
