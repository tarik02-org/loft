import type { RowOf } from "@loft/client/timeline/row";
import { Button } from "@loft/ui/button";
import { DiffStat } from "@loft/ui/DiffStat";
import { FileName } from "@loft/ui/FileName";
import { Fold } from "@loft/ui/Fold";
import { Tip } from "@loft/ui/Tip";
import * as PosixPath from "@loft/utils/PosixPath";
import { FileIcon } from "lucide-react";
import { useContext, useId } from "react";

import { TimelineContext } from "#/components/timeline/context.ts";

/** So many are in sight. With one or two more there is no button for them. */
const SHOWN = 6;
const MOST_SHOWN = 8;

type Files = RowOf<"changed">["files"];

const FileLines = ({ files }: { readonly files: Files }) =>
  files.map(({ path, at, added, removed }) => (
    <li key={`${at ?? ""} ${path}`} className="flex h-7 items-center gap-2.5 px-3 max-md:h-9">
      <FileIcon aria-hidden className="size-3.5 shrink-0 text-icon-muted" />
      <Tip says={path}>
        <span dir="ltr" className="min-w-0 flex-1 truncate">
          <FileName file={{ name: path, ...(at === undefined ? {} : { at }) }}>{PosixPath.name(path)}</FileName>
        </span>
      </Tip>
      <DiffStat added={added} removed={removed} className="text-xs" />
    </li>
  ));

/** What a turn has edited, file by file. */
export function ChangedFiles({ row: { id, files } }: { readonly row: RowOf<"changed"> }) {
  const { open } = useContext(TimelineContext);
  const listId = useId();
  const isLong = files.length > MOST_SHOWN;
  const isOpen = open.has(id);
  return (
    <div
      role="group"
      aria-label="Edited files"
      className="rounded-xl border bg-card py-1 text-sm transition-colors in-data-mark:bg-transparent"
    >
      <ul>
        <FileLines files={isLong ? files.slice(0, SHOWN) : files} />
      </ul>
      {isLong && (
        <>
          <Fold open={isOpen}>
            <ul id={listId}>
              <FileLines files={files.slice(SHOWN)} />
            </ul>
          </Fold>
          <Button
            size="xs"
            variant="ghost-muted"
            aria-expanded={isOpen}
            aria-controls={listId}
            className="ms-1.5"
            onClick={() => {
              open.toggle(id);
            }}
          >
            {isOpen ? "Show fewer" : `Show all ${files.length}`}
          </Button>
        </>
      )}
    </div>
  );
}
