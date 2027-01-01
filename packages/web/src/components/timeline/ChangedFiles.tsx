import type { ChangedFile, RowOf } from "@loft/client/timeline/row";
import * as RowId from "@loft/client/timeline/rowId";
import type { Lines } from "@loft/domain/changes";
import { DiffStat } from "@loft/ui/DiffStat";
import { FileName } from "@loft/ui/FileName";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import type { Toggles } from "@loft/ui/kept";
import { Tip } from "@loft/ui/Tip";
import * as PosixPath from "@loft/utils/PosixPath";
import { FileDiffIcon, FolderIcon } from "lucide-react";
import { useContext, useId, useState } from "react";
import type { ReactElement } from "react";

import { TimelineContext } from "#/components/timeline/context.ts";

const SHOWN = 6;

type Files = RowOf<"changed">["files"];

/** The longest shared path up to and including a slash. */
function sharedFolder(files: Files): string {
  const path = files[0]?.path ?? "";
  let folder = path.slice(0, path.lastIndexOf("/") + 1);
  while (!files.every((file) => file.path.startsWith(folder))) {
    folder = folder.slice(0, folder.slice(0, -1).lastIndexOf("/") + 1);
  }
  return folder;
}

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

function FileLine({
  file: { path, at, added, removed },
  prefix,
}: {
  readonly file: ChangedFile;
  readonly prefix: string;
}) {
  const name = PosixPath.name(path);
  const folder = path.slice(prefix.length, path.length - name.length);

  return (
    <li className="flex h-6 items-center gap-2 px-2 hover:bg-accent/40 max-md:h-7">
      <Tip says={path}>
        <span dir="ltr" className="flex min-w-0 flex-1 items-baseline">
          {folder !== "" && (
            <span dir="rtl" className="truncate text-xs text-faint-foreground">
              <bdi dir="ltr">{folder}</bdi>
            </span>
          )}
          <FileName
            className="max-w-full shrink-0 truncate font-medium text-foreground"
            file={{ name: path, ...(at === undefined ? {} : { at }) }}
          >
            {name}
          </FileName>
        </span>
      </Tip>
      <DiffStat inline omitZero added={added} removed={removed} className="shrink-0 gap-2 text-xs" />
    </li>
  );
}

interface BranchProps {
  readonly files: Files;
  readonly prefix: string;
  readonly remaining: number;
  readonly all: boolean;
  readonly folded: Toggles;
}

function Folder({ name, ...branch }: BranchProps & { readonly name: string }) {
  const expanded = !branch.folded.has(branch.prefix);

  return (
    <li>
      <button
        type="button"
        aria-expanded={expanded}
        className="flex h-6 w-full max-md:h-7 cursor-pointer items-center gap-1.5 px-2 text-xs font-medium text-muted-foreground hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
        onClick={() => {
          branch.folded.toggle(branch.prefix);
        }}
      >
        <FoldChevron isOpen={expanded} className="size-3.5 shrink-0" />
        <FolderIcon aria-hidden className="size-3.5 shrink-0 text-icon-muted" />
        <Tip says={branch.prefix}>
          <span dir="rtl" className="truncate">
            <bdi dir="ltr">{name}</bdi>
          </span>
        </Tip>
        <span className="text-faint-foreground tabular-nums">{branch.files.length}</span>
      </button>
      <Fold open={expanded} className="ms-3.5 border-s">
        <Branches {...branch} />
      </Fold>
    </li>
  );
}

/** Keep single files on one line and join folders until their paths diverge. */
function Branches({ files, prefix, remaining, all, folded }: BranchProps) {
  const groups = Map.groupBy(files, (file) => {
    const slash = file.path.indexOf("/", prefix.length);
    return slash === -1 || (prefix === "" && files.length <= 2) ? file : file.path.slice(0, slash + 1);
  });
  const shown: Array<ReactElement> = [];
  const more: Array<ReactElement> = [];
  let left = remaining;

  for (const group of groups.values()) {
    const rows = left > 0 ? shown : more;
    const [first] = group;
    if (first === undefined) {
      continue;
    }
    if (group.length === 1) {
      rows.push(<FileLine key={`${first.at ?? ""} ${first.path}`} file={first} prefix={prefix} />);
    } else {
      const folder = sharedFolder(group);
      rows.push(
        <Folder
          key={folder}
          name={folder === "/" ? folder : folder.slice(prefix.length, -1)}
          prefix={folder}
          files={group}
          remaining={left > 0 ? left : group.length}
          all={all}
          folded={folded}
        />,
      );
    }
    left -= group.length;
  }

  return (
    <>
      {shown.length > 0 && <ul>{shown}</ul>}
      {more.length > 0 && (
        <Fold open={all}>
          <ul>{more}</ul>
        </Fold>
      )}
    </>
  );
}

/** What a turn has edited, file by file. */
export function ChangedFiles({ row: { id, files } }: { readonly row: RowOf<"changed"> }) {
  const { open } = useContext(TimelineContext);
  const listId = useId();
  const expanded = !open.has(RowId.shut(id));
  const all = open.has(id);
  const [closed, setClosed] = useState<ReadonlyArray<string>>([]);
  const folded: Toggles = {
    has: (path) => closed.includes(path),
    toggle: (path) => {
      setClosed((paths) => (paths.includes(path) ? paths.filter((other) => other !== path) : [...paths, path]));
    },
  };

  const root = files.length > 2 ? sharedFolder(files) : "";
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
        className="flex min-h-9 w-full cursor-pointer items-center gap-2 bg-muted/40 px-3 font-medium hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
        onClick={() => {
          open.toggle(RowId.shut(id));
        }}
      >
        <FileDiffIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="me-auto flex min-w-0 items-baseline gap-2 text-start @max-md:flex-col @max-md:gap-0 @max-md:py-1">
          <span className="shrink-0">{files.length === 1 ? "1 file changed" : `${files.length} files changed`}</span>
          {root !== "" && (
            <Tip says={root}>
              <span dir="rtl" className="max-w-full truncate text-xs font-normal text-faint-foreground">
                <bdi dir="ltr">{root === "/" ? root : root.slice(0, -1)}</bdi>
              </span>
            </Tip>
          )}
        </span>
        <DiffStat inline omitZero added={added} removed={removed} className="shrink-0 gap-2 text-xs" />
        <Balance added={added} removed={removed} />
        <FoldChevron isOpen={expanded} className="size-4 shrink-0 text-muted-foreground" />
      </button>

      <Fold open={expanded} id={listId}>
        <div className="border-t px-1 py-0.5">
          <Branches files={files} prefix={root} remaining={SHOWN} all={all} folded={folded} />
        </div>

        {files.length > SHOWN && (
          <button
            type="button"
            aria-expanded={all}
            className="flex h-8 w-full cursor-pointer items-center justify-center gap-1 border-t text-xs font-medium text-muted-foreground hover:bg-accent/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
            onClick={() => {
              if (!all) {
                setClosed([]);
              }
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
