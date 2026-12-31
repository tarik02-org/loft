import * as Effect from "effect/Effect";
import { folderName, shortPath } from "@loft/client/files/folders";
import { showHidden } from "@loft/domain/hiddenText";
import type { FolderAsk } from "@loft/domain/Request";
import { Button } from "@loft/ui/button";
import { DialogPresence, ViewDialog } from "@loft/ui/dialogs";
import * as PosixPath from "@loft/utils/PosixPath";
import { Fragment, useState } from "react";

import { FolderBrowser } from "#/components/folders/FolderBrowser.tsx";

interface FolderFactsProps {
  readonly of: FolderAsk;
  /** The one that is chosen for each. */
  readonly chosen: ReadonlyArray<string>;
  readonly onChoose: (chosen: ReadonlyArray<string>) => void;
}

/** Where an agent begins in an environment, which the person can say otherwise. It is no limit, and is not called one. */
export function FolderFacts({ of: { environmentId, home, folders }, chosen, onChoose }: FolderFactsProps) {
  const [choosing, setChoosing] = useState<number>();
  const start = choosing === undefined ? undefined : chosen[choosing];
  return (
    <>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1 text-sm">
        {folders.map(({ path, isMade = false }, index) => {
          const own = chosen[index] ?? path;
          return (
            <Fragment key={path}>
              <dt className="text-muted-foreground">{index === 0 ? "Starts in" : "Also in"}</dt>
              <dd className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="min-w-0 font-mono text-xs leading-5 wrap-anywhere">
                  {showHidden(shortPath(own, home))}
                </span>
                {isMade && own === path && <span className="text-xs text-muted-foreground">makes it</span>}
                <Button
                  size="xs"
                  variant="ghost-muted"
                  aria-label={`Change the folder ${folderName(own)}`}
                  className="-my-0.5 ms-auto"
                  onClick={() => {
                    setChoosing(index);
                  }}
                >
                  Change…
                </Button>
              </dd>
            </Fragment>
          );
        })}
      </dl>
      <DialogPresence>
        {choosing === undefined ? undefined : (
          <ViewDialog
            title="Choose a folder"
            className="gap-3"
            onClose={() => {
              setChoosing(undefined);
            }}
          >
            <div className="min-w-0 overflow-hidden rounded-xl border border-border/60 bg-card">
              <FolderBrowser
                environmentId={environmentId}
                start={start?.startsWith("/") === true ? PosixPath.parent(start) : undefined}
                onChoose={(path) =>
                  Effect.sync(() => {
                    onChoose(chosen.with(choosing, path));
                    setChoosing(undefined);
                  })
                }
              />
            </div>
          </ViewDialog>
        )}
      </DialogPresence>
    </>
  );
}
