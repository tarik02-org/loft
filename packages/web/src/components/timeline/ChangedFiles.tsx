import type { ChangedFile, RowOf } from "@loft/client/timeline/row";
import * as RowId from "@loft/client/timeline/rowId";
import { DiffStat } from "@loft/ui/DiffStat";
import { FileNamesContext } from "@loft/ui/FileName";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import type { Toggles } from "@loft/ui/kept";
import { OPENS } from "@loft/ui/opens";
import { Tip } from "@loft/ui/Tip";
import { cn } from "@loft/ui/utils";
import * as PosixPath from "@loft/utils/PosixPath";
import { FileDiffIcon, FolderIcon } from "lucide-react";
import { useContext, useId, useState } from "react";
import type { ReactElement } from "react";

import { TimelineContext } from "#/components/timeline/context.ts";

const SHOWN = 6;

type Files = RowOf<"changed">["files"];

const ROW_BASE = "flex h-6 w-full max-md:h-7 items-center rounded-sm text-xs transition-colors";

/** The longest shared path up to and including a slash. */
function sharedFolder(files: Files): string {
  const path = files[0]?.path ?? "";
  let folder = path.slice(0, path.lastIndexOf("/") + 1);
  while (!files.every((file) => file.path.startsWith(folder))) {
    folder = folder.slice(0, folder.slice(0, -1).lastIndexOf("/") + 1);
  }
  return folder;
}

function FileLine({
  file,
  onOpen,
  prefix,
}: {
  readonly file: ChangedFile;
  readonly onOpen: BranchProps["onOpen"];
  readonly prefix: string;
}) {
  const { path, at, added, removed } = file;
  const files = useContext(FileNamesContext);
  const [looked, setLooked] = useState<{
    readonly path: string;
    readonly at: string | undefined;
    readonly isThere: boolean;
  }>();
  const isThere = looked !== undefined && looked.path === path && looked.at === at ? looked.isThere : undefined;
  const isGone = onOpen === undefined && isThere === false;

  const name = PosixPath.name(path);
  const folder = path.slice(prefix.length, path.length - name.length);
  const named = { name: path, ...(at === undefined ? {} : { at }) };

  const content = (
    <>
      <span dir="ltr" className="flex min-w-0 flex-1 items-baseline">
        {folder !== "" && (
          <span dir="rtl" className="truncate text-faint-foreground">
            <bdi dir="ltr">{folder}</bdi>
          </span>
        )}
        <span
          className={cn(
            "max-w-full shrink-0 truncate font-medium underline-offset-2",
            isGone
              ? "text-faint-foreground line-through"
              : files === undefined && onOpen === undefined
                ? "text-foreground/90"
                : "text-foreground/90 group-hover/file:text-link group-hover/file:underline group-focus-visible/file:text-link group-focus-visible/file:underline",
          )}
        >
          {name}
        </span>
        {at !== undefined && <span className="ms-1.5 truncate text-faint-foreground">{at}</span>}
      </span>
      <DiffStat inline omitZero added={added} removed={removed} className="shrink-0 gap-1.5 text-2xs" />
    </>
  );

  if (files === undefined && onOpen === undefined) {
    return (
      <li>
        <Tip says={path}>
          <div className={cn(ROW_BASE, "gap-2 px-2")}>{content}</div>
        </Tip>
      </li>
    );
  }

  const look = () => {
    if (files === undefined || onOpen !== undefined) {
      return;
    }
    void files.has(named).then(
      (isHere) => setLooked({ path, at, isThere: isHere }),
      () => undefined,
    );
  };

  return (
    <li>
      <Tip says={isGone ? `${path}\nThis file no longer exists` : path}>
        <button
          type="button"
          {...(isGone ? { "aria-disabled": true } : OPENS)}
          className={cn(
            ROW_BASE,
            "group/file gap-2 px-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            isGone ? "cursor-default opacity-70" : "cursor-pointer hover:bg-accent/80 active:bg-accent",
          )}
          onPointerEnter={look}
          onFocus={look}
          onClick={() => {
            if (onOpen !== undefined) {
              onOpen(file);
              return;
            }
            if (files === undefined) {
              return;
            }
            if (!isGone) {
              files.open(named);
              return;
            }
            void files.has(named).then(
              (isHere) => {
                setLooked({ path, at, isThere: isHere });
                if (isHere) {
                  files.open(named);
                }
                return undefined;
              },
              () => undefined,
            );
          }}
        >
          {content}
        </button>
      </Tip>
    </li>
  );
}

interface BranchProps {
  readonly files: Files;
  readonly onOpen: ((file: ChangedFile) => void) | undefined;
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
        className={cn(
          ROW_BASE,
          "cursor-pointer gap-1 px-1.5 text-muted-foreground hover:bg-accent/70 hover:text-foreground active:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
        )}
        onClick={() => {
          branch.folded.toggle(branch.prefix);
        }}
      >
        <FoldChevron isOpen={expanded} className="size-3 shrink-0" />
        <FolderIcon aria-hidden className="size-3.5 shrink-0 text-icon-muted" />
        <Tip says={branch.prefix}>
          <span dir="rtl" className="truncate">
            <bdi dir="ltr">{name}</bdi>
          </span>
        </Tip>
        <span className="text-2xs text-faint-foreground tabular-nums">{branch.files.length}</span>
      </button>
      <Fold open={expanded} className="ms-2.5 border-s border-border/45">
        <Branches {...branch} />
      </Fold>
    </li>
  );
}

/** Keep single files on one line and join folders until their paths diverge. */
function Branches({ files, prefix, remaining, all, folded, onOpen }: BranchProps) {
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
      rows.push(<FileLine key={`${first.at ?? ""} ${first.path}`} file={first} prefix={prefix} onOpen={onOpen} />);
    } else {
      const folder = sharedFolder(group);
      rows.push(
        <Folder
          key={folder}
          name={folder === "/" ? folder : folder.slice(prefix.length, -1)}
          prefix={folder}
          files={group}
          onOpen={onOpen}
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
export function ChangedFiles({ row: { id, files, first } }: { readonly row: RowOf<"changed"> }) {
  const { open, openChanges } = useContext(TimelineContext);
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
      className="@container overflow-clip rounded-lg border border-border/50 bg-muted text-xs transition-colors in-data-mark:bg-transparent"
    >
      <div className="flex min-h-8 items-center">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={expanded ? listId : undefined}
          className="flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-1.5 px-2.5 py-1 text-start text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground active:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
          onClick={() => {
            open.toggle(RowId.shut(id));
          }}
        >
          <FoldChevron isOpen={expanded} className="size-3.5 shrink-0 text-icon-muted" />
          <span className="me-auto flex min-w-0 items-baseline gap-1.5 @max-sm:flex-col @max-sm:gap-0">
            <span className="shrink-0 font-medium text-foreground/90">
              {files.length === 1 ? "1 file changed" : `${files.length} files changed`}
            </span>
            {root !== "" && (
              <Tip says={root}>
                <span dir="rtl" className="max-w-full truncate text-2xs font-normal text-faint-foreground">
                  <bdi dir="ltr">{root === "/" ? root : root.slice(0, -1)}</bdi>
                </span>
              </Tip>
            )}
          </span>
          <DiffStat inline omitZero added={added} removed={removed} className="shrink-0 gap-1.5 text-2xs" />
        </button>

        {openChanges !== undefined && (
          <>
            <span aria-hidden className="h-3.5 w-px shrink-0 bg-border/50" />
            <Tip says="Open diff">
              <button
                type="button"
                {...OPENS}
                aria-label="Open diff"
                className="m-1 flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-sm px-1.5 text-2xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground active:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-md:h-7 max-md:px-2"
                onClick={(event) => {
                  event.stopPropagation();
                  openChanges(first);
                }}
              >
                <FileDiffIcon aria-hidden className="size-3.5 shrink-0" />
                <span>Diff</span>
              </button>
            </Tip>
          </>
        )}
      </div>

      <Fold open={expanded} id={listId}>
        <div className="border-t border-border/45 px-1 py-1">
          <Branches
            onOpen={openChanges === undefined ? undefined : (file) => openChanges(first, file)}
            files={files}
            prefix={root}
            remaining={SHOWN}
            all={all}
            folded={folded}
          />
        </div>

        {files.length > SHOWN && (
          <button
            type="button"
            aria-expanded={all}
            className="flex h-7 w-full cursor-pointer items-center justify-center gap-1 border-t border-border/45 text-2xs font-medium text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground active:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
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
