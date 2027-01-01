import type { RowOf } from "@loft/client/timeline/row";
import * as RowId from "@loft/client/timeline/rowId";
import type { Lines } from "@loft/domain/changes";
import { DiffStat } from "@loft/ui/DiffStat";
import { FileName } from "@loft/ui/FileName";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { Tip } from "@loft/ui/Tip";
import * as PosixPath from "@loft/utils/PosixPath";
import { FileDiffIcon } from "lucide-react";
import { useContext, useId } from "react";

import { TimelineContext } from "#/components/timeline/context.ts";

const SHOWN = 6;

type Files = RowOf<"changed">["files"];

function Balance({ added, removed }: Lines) {
  if (added + removed === 0) {
    return null;
  }
  const share = Math.round((5 * added) / (added + removed));
  const green = added > 0 && removed > 0 ? Math.max(1, Math.min(4, share)) : share;

  return (
    <span aria-hidden className="flex shrink-0 gap-0.5 opacity-75 @max-[19rem]:hidden">
      {[0, 1, 2, 3, 4].map((i) => (
        <span
          key={i}
          className={
            i < green ? "size-1.5 rounded-xs bg-success-foreground" : "size-1.5 rounded-xs bg-destructive-foreground"
          }
        />
      ))}
    </span>
  );
}

function Folder({ path }: { readonly path: string }) {
  if (!path.includes("/")) {
    return null;
  }
  const folder = PosixPath.parent(path);
  const start = folder === "/" ? 0 : folder.lastIndexOf("/") + 1;

  return (
    <span dir="rtl" className="truncate text-xs text-faint-foreground">
      <bdi dir="ltr">
        <span className="@max-md:hidden">{folder.slice(0, start)}</span>
        {folder.slice(start)}
      </bdi>
    </span>
  );
}

const FileLines = ({ files }: { readonly files: Files }) => (
  <ul>
    {files.map(({ path, at, added, removed }) => (
      <li key={`${at ?? ""} ${path}`} className="flex h-7 items-center gap-2 px-3 hover:bg-accent/40 max-md:h-8">
        <Tip says={path}>
          <span dir="ltr" className="flex min-w-0 flex-1 items-baseline gap-2">
            <FileName
              className="max-w-full shrink-0 truncate font-medium text-foreground"
              file={{ name: path, ...(at === undefined ? {} : { at }) }}
            >
              {PosixPath.name(path)}
            </FileName>
            <Folder path={path} />
          </span>
        </Tip>
        <DiffStat inline omitZero added={added} removed={removed} className="shrink-0 gap-2 text-xs" />
      </li>
    ))}
  </ul>
);

/** What a turn has edited, file by file. */
export function ChangedFiles({ row: { id, files } }: { readonly row: RowOf<"changed"> }) {
  const { open } = useContext(TimelineContext);
  const listId = useId();
  const moreId = useId();
  const expanded = !open.has(RowId.shut(id));
  const all = open.has(id);
  const added = files.reduce((sum, file) => sum + file.added, 0);
  const removed = files.reduce((sum, file) => sum + file.removed, 0);

  return (
    <div
      role="group"
      aria-label="Edited files"
      className="@container overflow-clip rounded-xl border bg-card text-sm transition-colors in-data-mark:bg-transparent"
    >
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        className="flex min-h-10 w-full cursor-pointer items-center gap-2 bg-muted/40 px-3 font-medium hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
        onClick={() => {
          open.toggle(RowId.shut(id));
        }}
      >
        <FileDiffIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="me-auto">{files.length === 1 ? "1 file changed" : `${files.length} files changed`}</span>
        <DiffStat inline omitZero added={added} removed={removed} className="shrink-0 gap-2 text-xs" />
        <Balance added={added} removed={removed} />
        <FoldChevron isOpen={expanded} className="size-4 shrink-0 text-muted-foreground" />
      </button>

      <Fold open={expanded} id={listId}>
        <div className="border-t py-1">
          <FileLines files={files.slice(0, SHOWN)} />
          {files.length > SHOWN && (
            <Fold open={all} id={moreId}>
              <FileLines files={files.slice(SHOWN)} />
            </Fold>
          )}
        </div>

        {files.length > SHOWN && (
          <button
            type="button"
            aria-expanded={all}
            aria-controls={all ? moreId : undefined}
            className="flex h-9 w-full cursor-pointer items-center justify-center gap-1 border-t text-xs font-medium text-muted-foreground hover:bg-accent/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
            onClick={() => {
              open.toggle(id);
            }}
          >
            {all ? "Show fewer" : `Show all ${files.length} files`}
            <FoldChevron isOpen={all} points="down" className="size-3.5" />
          </button>
        )}
      </Fold>
    </div>
  );
}
