import { foldersOf } from "@loft/domain/changes";
import { MANIFEST } from "@loft/domain/Skill";
import type { SkillFile } from "@loft/domain/Skill";
import type { Anchor } from "@loft/ui/anchor";
import { Button } from "@loft/ui/button";
import { ContextMenu } from "@loft/ui/ContextMenu";
import { Input } from "@loft/ui/input";
import { keptHere } from "@loft/ui/kept";
import { Tree } from "@loft/ui/Tree";
import { rowAt, useRowHeight } from "@loft/ui/treeView";
import type { TreeView } from "@loft/ui/treeView";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { isProgram } from "#/components/skills/skillFiles.ts";

/** What can be done to the files of one's own skill. */
export interface FileChanging {
  readonly onAdd: (path: string) => void;
  readonly onRemove: (path: string) => void;
}

/** Which folders are folded, for who shows the files again. */
export function useFilesView(): TreeView {
  const [folded, onFold] = useState<ReadonlySet<string>>(new Set());
  const [kept] = useState(() => keptHere<Anchor>());
  // The tree is filled and folded by effects, which go by these.
  return useMemo(() => ({ folded, onFold, kept }), [folded, kept]);
}

export interface SkillFilesProps {
  readonly files: ReadonlyArray<SkillFile>;
  readonly current: SkillFile | undefined;
  readonly view: TreeView;
  readonly onSelect: (path: string) => void;
  readonly changing?: FileChanging | undefined;
}

const FIRST = [MANIFEST];

/** The files of a skill in their folders, what an agent reads first at the top. */
export function SkillFiles({ files, current, view, onSelect, changing }: SkillFilesProps) {
  const rowHeight = useRowHeight();
  const [typed, setTyped] = useState<string>();
  const pressed = useRef<string>(undefined);
  const listed = useMemo(
    () =>
      files.map(({ path, size, digest }) => ({
        path: `/${path}`,
        kind: "file" as const,
        size: digest === "" ? undefined : size,
      })),
    [files],
  );
  const programs = new Set(files.filter(isProgram).map(({ path }) => `/${path}`));
  const rows = files.length + foldersOf(files.map(({ path }) => path)).length;
  const tree = (
    // As high as all of it unfolded, and in less room it scrolls.
    <div
      className="flex min-h-0 flex-col pe-1.5"
      style={{ height: `calc(${rows * rowHeight}px + var(--spacing) * 2)` }}
    >
      <Tree
        files={listed}
        order={FIRST}
        current={current && `/${current.path}`}
        view={view}
        detail={(path) => (programs.has(path) ? "runs" : undefined)}
        onSelect={(path) => {
          if (path !== undefined) {
            onSelect(path.slice(1));
          }
        }}
      />
    </div>
  );
  if (changing === undefined) {
    return tree;
  }
  const canBeRemoved = (path: string | undefined): path is string =>
    path !== undefined && path !== MANIFEST && files.some((file) => file.path === path);
  const removed = current?.path;
  return (
    <div className="flex min-h-0 flex-col">
      <ContextMenu
        render={
          <div
            className="flex min-h-0 flex-col"
            onContextMenuCapture={({ nativeEvent }) => {
              pressed.current = rowAt(nativeEvent);
            }}
          />
        }
        entries={() => {
          const path = pressed.current;
          return [
            {
              label: "Add file",
              icon: PlusIcon,
              onSelect: () => {
                setTyped(path?.slice(0, path.lastIndexOf("/") + 1) ?? "");
              },
            },
            canBeRemoved(path) && {
              label: "Remove",
              icon: Trash2Icon,
              destructive: true,
              onSelect: () => {
                changing.onRemove(path);
              },
            },
          ];
        }}
      >
        {tree}
      </ContextMenu>
      <div className="flex min-h-(--row-height) shrink-0 items-center gap-1 px-2 pb-1 max-md:min-h-12">
        {typed === undefined ? (
          <>
            <Button
              size="sm"
              variant="ghost-muted"
              className="min-w-0 flex-1 justify-start gap-2 px-(--sidebar-row-content-inset) font-normal [&>svg]:size-3.5"
              onClick={() => {
                setTyped("");
              }}
            >
              <PlusIcon />
              Add file
            </Button>
            {canBeRemoved(removed) && (
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={`Remove ${removed}`}
                title={`Remove ${removed}`}
                onClick={() => {
                  changing.onRemove(removed);
                }}
              >
                <Trash2Icon />
              </Button>
            )}
          </>
        ) : (
          <NewFile files={files} typed={typed} onType={setTyped} onAdd={changing.onAdd} />
        )}
      </div>
    </div>
  );
}

interface NewFileProps extends Pick<SkillFilesProps, "files">, Pick<FileChanging, "onAdd"> {
  readonly typed: string;
  readonly onType: (typed: string | undefined) => void;
}

function NewFile({ files, typed, onType, onAdd }: NewFileProps) {
  const path = typed.trim().replace(/^\/+/, "");
  const canBeAdded =
    path.split("/").every((name) => name !== "" && name !== "." && name !== "..") &&
    !files.some((file) => `${file.path}/`.startsWith(`${path}/`) || path.startsWith(`${file.path}/`));
  const add = () => {
    if (canBeAdded) {
      onAdd(path);
      onType(undefined);
    }
  };
  return (
    <>
      <Input
        autoFocus
        size="sm"
        aria-label="Path of a new file"
        placeholder="scripts/run.sh"
        className="min-w-0 flex-1"
        value={typed}
        onChange={({ currentTarget }) => {
          onType(currentTarget.value);
        }}
        onBlur={() => {
          if (path === "") {
            onType(undefined);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            add();
          } else if (event.key === "Escape") {
            event.stopPropagation();
            onType(undefined);
          }
        }}
      />
      <Button size="sm" variant="outline" disabled={!canBeAdded} onClick={add}>
        Add
      </Button>
    </>
  );
}
