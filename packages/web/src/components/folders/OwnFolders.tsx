import { SHOWN_HERE, useChanging } from "@loft/plugin/client/change";
import type { Reason } from "@loft/utils/Reason";
import type * as Effect from "effect/Effect";
import { cn } from "@loft/ui/utils";
import * as PosixPath from "@loft/utils/PosixPath";
import { CheckIcon, ChevronRightIcon, FolderIcon, GitBranchIcon } from "lucide-react";
import type { ReactNode } from "react";

import type { Own } from "@loft/client/folders/mainFolders";
import { STEP, stepAlong } from "@loft/ui/stepAlong";
import { folderName } from "@loft/client/files/folders";

interface OwnFoldersProps {
  readonly own: ReadonlyArray<Own>;
  readonly none: { readonly name: string; readonly onNone: () => void } | undefined;
  readonly onChoose: (path: string) => Effect.Effect<unknown, Reason>;
  readonly onLook: () => void;
}

/** The folders that were chosen before, of which one press makes another the main one, and the way to a new one. */
export function OwnFolders({ own, none, onChoose, onLook }: OwnFoldersProps) {
  const choose = useChanging(onChoose);
  return (
    <div role="menu" aria-label="Default folder" tabIndex={-1} className="grid p-1 outline-none" onKeyDown={stepAlong}>
      {own.map(({ path, isMain, isRepository }, index) => (
        <Row
          key={path}
          icon={isRepository ? GitBranchIcon : FolderIcon}
          isChosen={isMain}
          isFirst={isMain || (index === 0 && !own.some((one) => one.isMain))}
          onPress={() => {
            if (!choose.isPending) {
              choose.mutate(path, { failed: SHOWN_HERE });
            }
          }}
          end={<CheckIcon aria-hidden className={cn("size-3.5 shrink-0", !isMain && "invisible")} />}
        >
          <span className="max-w-3/5 shrink-0 truncate">{folderName(path)}</span>
          {/* The end of a long path says more than how it begins. */}
          <span className="min-w-0 flex-1 truncate text-left text-xs text-muted-foreground" dir="rtl">
            <bdi>{PosixPath.parent(path)}</bdi>
          </span>
        </Row>
      ))}
      {none !== undefined && (
        <Row onPress={none.onNone}>
          <span className="truncate">{none.name}</span>
        </Row>
      )}
      <div aria-hidden className="mx-2 my-1 h-px bg-border" />
      <Row onPress={onLook} end={<ChevronRightIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />}>
        Another folder…
      </Row>
      {choose.error !== null && (
        <p role="alert" className="px-2 py-1.5 text-xs wrap-anywhere text-error-foreground">
          {choose.error.message}
        </p>
      )}
    </div>
  );
}

interface RowProps {
  readonly icon?: typeof FolderIcon;
  /** Only of those of which one is chosen. */
  readonly isChosen?: boolean;
  /** Whether it has the focus at first. */
  readonly isFirst?: boolean;
  readonly end?: ReactNode;
  readonly onPress: () => void;
  readonly children: ReactNode;
}

const Row = ({ icon: Icon, isChosen, isFirst = false, end, onPress, children }: RowProps) => (
  <button
    {...STEP}
    type="button"
    role={isChosen === undefined ? "menuitem" : "menuitemradio"}
    aria-checked={isChosen}
    autoFocus={isFirst}
    className="flex min-h-8 max-md:min-h-12 max-md:text-base w-full min-w-0 cursor-pointer items-center gap-2 rounded-sm px-2 text-start text-sm outline-none hover:bg-accent focus-visible:bg-accent"
    onClick={onPress}
  >
    {Icon === undefined ? (
      <span className="size-4 shrink-0" />
    ) : (
      <Icon aria-hidden className="size-4 shrink-0 text-icon-muted" />
    )}
    {children}
    {end !== undefined && <span className="ms-auto shrink-0">{end}</span>}
  </button>
);
