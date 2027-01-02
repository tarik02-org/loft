import type { ChangedFile } from "@loft/domain/Repository";
import { FileTree } from "@pierre/trees/react";
import { ChevronsDownUpIcon, ChevronsUpDownIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type { ReactNode } from "react";

import { foldersOf, treeStatusOf } from "@loft/domain/changes";
import { Button } from "#/base/button.tsx";
import { SidePane } from "#/scroll/SidePane.tsx";
import type { PaneSize } from "#/scroll/SidePane.tsx";
import { foldingIn, useCarriedRows, useRowHeight, useTree, useTreeView } from "#/scroll/treeView.ts";
import type { CarryRows, TreeView } from "#/scroll/treeView.ts";

interface ChangedTreeProps {
  readonly files: ReadonlyArray<ChangedFile>;
  readonly view: TreeView;
  readonly size: PaneSize;
  readonly onSelect: (path: string) => void;
  /** For files that a message can speak of. */
  readonly onCarry?: CarryRows;
  readonly className?: string;
  /** How many there are with those that are left out here. */
  readonly total?: number | undefined;
  /** Stands below them. */
  readonly end?: ReactNode;
}

/** The changed files by their folders. */
export function ChangedTree(props: ChangedTreeProps) {
  const rowHeight = useRowHeight();
  return <Rows key={rowHeight} rowHeight={rowHeight} {...props} />;
}

function Rows({
  files,
  view,
  size,
  rowHeight,
  onSelect,
  onCarry,
  className,
  total,
  end,
}: ChangedTreeProps & { readonly rowHeight: number }) {
  const paths = useMemo(() => files.map(({ path }) => path), [files]);
  const folders = useMemo(() => foldersOf(paths), [paths]);
  // The model keeps the first of each that it was given.
  const select = useRef(onSelect);
  useEffect(() => {
    select.current = onSelect;
  }, [onSelect]);
  const { folded, onFold } = view;
  const carried = useCarriedRows(onCarry);
  const model = useTree(
    {
      ...carried.options,
      flattenEmptyDirectories: true,
      paths,
      search: false,
      onSelectionChange: ([path]) => {
        if (path !== undefined && !path.endsWith("/")) {
          select.current(path);
        }
      },
    },
    rowHeight,
    foldingIn(onFold),
  );
  const shown = useRef(paths);
  useLayoutEffect(() => {
    const [before, after] = [new Set(shown.current), new Set(paths)];
    // Only what changed, so that folders stay as a person left them.
    model.batch([
      ...shown.current.filter((path) => !after.has(path)).map((path) => ({ type: "remove", path }) as const),
      ...paths.filter((path) => !before.has(path)).map((path) => ({ type: "add", path }) as const),
    ]);
    const left = new Set(folders);
    for (const folder of foldersOf(shown.current).toReversed()) {
      if (!left.has(folder) && model.getItem(folder) !== null) {
        model.remove(folder, { recursive: true });
      }
    }
    shown.current = paths;
    model.setGitStatus(files.map((file) => ({ path: file.path, status: treeStatusOf(file) })));
  }, [files, folders, model, paths]);
  const box = useTreeView(model, folders, view);

  const isFolded = folders.length > 0 && folders.every((path) => folded.has(path));
  const foldAll = () => {
    onFold((before) => {
      const others = [...before].filter((path) => !folders.includes(path));
      return new Set(isFolded ? others : [...others, ...folders]);
    });
  };
  const label = isFolded ? "Expand all folders" : "Collapse all folders";
  return (
    <SidePane
      label="Width of the file tree"
      side="end"
      size={size}
      usual={256}
      {...(className === undefined ? {} : { className })}
    >
      <aside
        ref={box}
        aria-label="Changed files"
        className="flex min-h-0 flex-1 flex-col bg-background"
        {...carried.props}
      >
        <div className="flex h-10 min-h-10 shrink-0 items-center gap-1 border-b border-border/60 px-2 text-xs text-muted-foreground">
          <span className="px-1 font-medium text-foreground">Files</span>
          <span className="ml-auto tabular-nums">
            {total !== undefined && total > files.length ? `${files.length} of ${total}` : files.length}
          </span>
          {folders.length > 0 && (
            <Button size="icon-xs" variant="ghost" aria-label={label} title={label} onClick={foldAll}>
              {isFolded ? <ChevronsUpDownIcon className="size-3.5" /> : <ChevronsDownUpIcon className="size-3.5" />}
            </Button>
          )}
        </div>
        <FileTree
          model={model}
          aria-label="Changed files"
          className="my-1 min-h-0 flex-1 overflow-hidden"
          onClickCapture={({ nativeEvent }) => {
            // The model says nothing of a click on the row that is selected already.
            const [path] = model.getSelectedPaths();
            const isSame = nativeEvent
              .composedPath()
              .some((node) => node instanceof HTMLElement && node.dataset["itemPath"] === path);
            if (path !== undefined && !path.endsWith("/") && isSame) {
              onSelect(path);
            }
          }}
        />
        {end}
      </aside>
    </SidePane>
  );
}
