import { FileTree } from "@pierre/trees/react";
import * as FileSize from "@loft/utils/FileSize";
import { useLayoutEffect, useRef } from "react";

import { foldersOf } from "@loft/domain/changes";
import { fromTree, toTree } from "@loft/domain/fileTree";
import type { TreeFile } from "@loft/domain/fileTree";
import {
  drawAgain,
  foldingIn,
  pressedAgain,
  useCarriedRows,
  useRowHeight,
  useTree,
  useTreeView,
} from "#/scroll/treeView.ts";
import type { CarryRows, TreeView } from "#/scroll/treeView.ts";

interface TreeProps {
  readonly files: ReadonlyArray<TreeFile>;
  /** The file that is open beside it. It stays chosen, also as a folder is pressed. */
  readonly current?: string | undefined;
  /** Its top rows in this order, before all others. */
  readonly order?: ReadonlyArray<string>;
  /** Said of a file instead of its size. */
  readonly detail?: (path: string) => string | undefined;
  readonly view: TreeView;
  readonly onSelect?: (path: string | undefined) => void;
  /** Told of all that are chosen, by their rows. It has to stay the same function. */
  readonly onChosen?: (treePaths: ReadonlyArray<string>) => void;
  /** For files that a message can speak of. */
  readonly onCarry?: CarryRows;
}

/** Files by their folders, whose rows say how large each is. */
export function Tree(props: TreeProps) {
  const rowHeight = useRowHeight();
  return <Rows key={rowHeight} rowHeight={rowHeight} {...props} />;
}

function Rows({
  files,
  order,
  current,
  detail,
  view,
  rowHeight,
  onSelect,
  onChosen,
  onCarry,
}: TreeProps & { readonly rowHeight: number }) {
  const paths = files.map(toTree);
  const folders = foldersOf(paths);
  // The model asks when it draws a row, long after it was made.
  const sizes = useRef(new Map<string, number | undefined>());
  const carried = useCarriedRows(onCarry);
  const model = useTree(
    {
      ...carried.options,
      paths,
      ...(order === undefined ? {} : { rootOrder: order }),
      onSelectionChange: (chosen) => {
        latest.current.choose(chosen);
      },
      renderRowDecoration: ({ item }) => {
        const path = fromTree(item.path);
        const size = item.kind === "file" ? sizes.current.get(path) : undefined;
        return size === undefined ? null : { text: detail?.(path) ?? FileSize.say(size) };
      },
    },
    rowHeight,
    foldingIn(view.onFold),
  );
  const latest = useRef<{ readonly choose: (chosen: ReadonlyArray<string>) => void }>({ choose: () => {} });
  useLayoutEffect(() => {
    latest.current = {
      choose: (chosen) => {
        onChosen?.(chosen);
        const [path] = chosen;
        if (current !== undefined && path?.endsWith("/") === true) {
          model.restoreSelection([current.slice(1)], current.slice(1));
        } else if (path === undefined || fromTree(path) !== current) {
          onSelect?.(path === undefined ? undefined : fromTree(path));
        }
      },
    };
  }, [current, model, onChosen, onSelect]);
  const shown = useRef(paths);
  useLayoutEffect(() => {
    sizes.current = new Map(files.map(({ path, size }) => [path, size]));
    const [before, after] = [new Set(shown.current), new Set(paths)];
    // Only what changed, so that folders stay as a person left them.
    const gone = shown.current.filter((path) => !after.has(path));
    const top = gone.filter(
      (path) => !gone.some((other) => other !== path && other.endsWith("/") && path.startsWith(other)),
    );
    model.batch([
      ...top.map((path) => ({ type: "remove", path, recursive: true }) as const),
      ...paths.filter((path) => !before.has(path)).map((path) => ({ type: "add", path }) as const),
    ]);
    const left = new Set([...folders, ...paths]);
    for (const folder of foldersOf(shown.current).toReversed()) {
      if (!left.has(folder) && model.getItem(folder) !== null) {
        model.remove(folder, { recursive: true });
      }
    }
    shown.current = paths;
    // The sizes may be others now.
    drawAgain(model);
  }, [files, folders, model, paths]);
  const box = useTreeView(model, folders, view);
  useLayoutEffect(() => {
    const path = current?.slice(1);
    if (path !== undefined && paths.includes(path) && !model.getSelectedPaths().includes(path)) {
      model.restoreSelection([path], path);
      model.scrollToPath(path, { offset: "nearest" });
    }
  }, [current, model, paths]);
  return (
    <div ref={box} className="flex min-h-0 flex-1 flex-col py-1" {...carried.props}>
      <FileTree
        model={model}
        aria-label="Files"
        className="min-h-0 flex-1"
        onClickCapture={({ nativeEvent }) => {
          const path = current === undefined ? undefined : pressedAgain(model, nativeEvent);
          if (path !== undefined) {
            onSelect?.(fromTree(path));
          }
        }}
      />
    </div>
  );
}
