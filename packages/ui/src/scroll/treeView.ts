import { FileTree } from "@pierre/trees";
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { DragEvent, PointerEvent } from "react";

import type { Anchor, Rows } from "#/scroll/anchor.ts";
import { holdAnchor } from "#/scroll/holdAnchor.ts";
import type { Hold } from "#/scroll/holdAnchor.ts";
import type { Kept } from "#/page/kept.ts";
import { slide } from "#/motion/slide.ts";
import { onResize } from "#/page/onResize.ts";
import { useIsPhone } from "#/page/useIsPhone.ts";
import treeCss from "#/scroll/tree.css?inline";

type TreeOptions = ConstructorParameters<typeof FileTree>[0];
type TreeModel = FileTree;

/** What a person did to a tree. The tree itself forgets it when it goes away. */
export interface TreeView {
  /** The folders that are folded, with a slash at the end; all others are open, new ones too. */
  readonly folded: ReadonlySet<string>;
  readonly onFold: (change: (folded: ReadonlySet<string>) => ReadonlySet<string>) => void;
  /** Where it is scrolled to. */
  readonly kept: Kept<Anchor | undefined>;
}

/** Those of the tree, in one color, and the sign to unfold that the app has everywhere. */
const ICONS = {
  set: "complete",
  colored: false,
  spriteSheet:
    '<svg xmlns="http://www.w3.org/2000/svg" display="none"><symbol id="loft-chevron" viewBox="0 0 24 24"><path d="m9 18 6-6-6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></symbol></svg>',
  remap: { "file-tree-icon-chevron": { name: "loft-chevron", viewBox: "0 0 24 24" } },
} as const;

function onRestyled(listener: () => void) {
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, { attributeFilter: ["style"] });
  return () => {
    observer.disconnect();
  };
}
/** In a page without its styles, which has none: the tree refuses what is no number. */
const USUAL = 32;
const readRowHeight = () =>
  Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--row-height")) || USUAL;

/** The least that a finger finds. */
const OF_FINGERS = 44;

/** How high the theme has rows, in pixels. A tree is made for one height, so it is the `key` of what makes it. */
export function useRowHeight(): number {
  const rowHeight = useSyncExternalStore(onRestyled, readRowHeight);
  return useIsPhone() ? Math.max(rowHeight, OF_FINGERS) : rowHeight;
}

/** Told of a folder, with a slash at the end, that a person has folded or unfolded. */
type OnFold = (folder: string, isFolded: boolean) => void;

/** For who keeps the names of those that are folded. */
export const foldingIn =
  (keep: TreeView["onFold"]): OnFold =>
  (folder, isFolded) => {
    keep((before) => (isFolded ? new Set([...before, folder]) : new Set([...before].filter((one) => one !== folder))));
  };

const makeTree = (options: TreeOptions, itemHeight: number) => {
  let tell: OnFold | undefined;
  const model = new FileTree({
    ...options,
    itemHeight,
    icons: ICONS,
    unsafeCSS: treeCss,
    initialExpansion: "open",
    onExpandedChange: (path, isExpanded) => {
      tell?.(path.endsWith("/") ? path : `${path}/`, !isExpanded);
    },
  });
  return {
    model,
    tellTo: (onFold: OnFold) => {
      tell = onFold;
    },
  };
};

/**
 * Makes the model of a tree, which tells what is folded. It keeps the first options that it was given.
 *
 * Not by the library's `useFileTree`: that destroys the model as its effects end, which they also do in a tab that is
 * only hidden, and nothing makes it anew. Nobody has to destroy it: it hears of nothing but itself, and goes with what
 * made it. What it has drawn is taken away by the library's component.
 */
export function useTree(options: TreeOptions, rowHeight: number, onFold: OnFold): TreeModel {
  const [{ model, tellTo }] = useState(() => makeTree(options, rowHeight));
  useLayoutEffect(() => {
    tellTo(onFold);
  }, [onFold, tellTo]);
  return model;
}

/** Draws the rows again, of which other things are said now. Not before it is there: it would make a place for itself. */
export function drawAgain(model: TreeModel): void {
  if (model.getFileTreeContainer() !== undefined) {
    model.render({});
  }
}

/** Gives a drag what the rows are, by their paths: all that are chosen, if the dragged one is among them. */
export type CarryRows = (transfer: DataTransfer, paths: ReadonlyArray<string>) => void;

/**
 * Lets rows be dragged out of a tree, but not from one folder to another. With a finger they are not: held down, it opens
 * the menu of the row. `options` are for the model, and `props` for an element around the tree.
 */
export function useCarriedRows(carry: CarryRows | undefined) {
  const pointer = useRef("");
  const dragged = useRef<ReadonlyArray<string>>([]);
  const options = useMemo(
    () => ({
      canDrag: (paths: ReadonlyArray<string>) => {
        dragged.current = paths;
        return pointer.current !== "touch";
      },
      canDrop: () => false,
    }),
    [],
  );
  return {
    options: carry === undefined ? {} : { dragAndDrop: options },
    props: {
      onPointerDownCapture: ({ pointerType }: PointerEvent) => {
        pointer.current = pointerType;
      },
      onDragStart: (event: DragEvent) => {
        // The tree has begun it, or has said no.
        if (!event.defaultPrevented) {
          carry?.(event.dataTransfer, dragged.current);
        }
      },
    },
  };
}

/** The path of the row that something happened to. */
export const rowAt = (event: Event): string | undefined =>
  event
    .composedPath()
    .map((node) => (node instanceof HTMLElement ? node.dataset["itemPath"] : undefined))
    .find((path) => path !== undefined);

/** The file whose row was pressed while it was chosen already, of which the model says nothing. */
export const pressedAgain = (model: TreeModel, event: Event): string | undefined => {
  const [path] = model.getSelectedPaths();
  return path !== undefined && !path.endsWith("/") && rowAt(event) === path ? path : undefined;
};

const rowsOf = (model: TreeModel): Rows => {
  const count = model.getVisibleCount();
  const height = model.getItemHeight();
  return {
    count,
    width: 0,
    idAt: (index) => model.getVisibleRows(index, index)[0]?.path ?? "",
    indexOf: (id) => {
      const index = model.getVisibleRows(0, count - 1).findIndex(({ path }) => path === id);
      return index === -1 ? undefined : index;
    },
    placeAt: (index) => ({ top: index * height, height }),
  };
};

/**
 * Shows a tree as it was left. To be called after the effect that gives the model its paths. The ref is for an element
 * around the tree.
 */
export function useTreeView(
  model: TreeModel,
  folders: ReadonlyArray<string>,
  { folded, kept }: Pick<TreeView, "folded" | "kept">,
) {
  useLayoutEffect(() => {
    model.setExpandedPaths(folders.filter((path) => !folded.has(path)));
  }, [model, folders, folded]);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (box.current === null) {
      return undefined;
    }
    let hold: Hold | undefined;
    const unsubscribe = model.subscribe(() => hold?.settle());
    // The tree draws itself after the effects of what is around it, but before anything has its size.
    const stopWaiting = onResize([box.current], () => {
      const scroller = model
        .getFileTreeContainer()
        ?.shadowRoot?.querySelector<HTMLElement>("[data-file-tree-virtualized-scroll]");
      const content = scroller?.firstElementChild;
      if (hold === undefined && scroller instanceof HTMLElement && content instanceof HTMLElement) {
        hold = holdAnchor({ scroller, content, rows: () => rowsOf(model), kept });
      }
    });
    return () => {
      stopWaiting();
      unsubscribe();
      hold?.stop();
    };
  }, [model, kept]);
  useLayoutEffect(() => {
    const around = box.current;
    if (around === null) {
      return undefined;
    }
    const onPress = (event: Event) => {
      const path = event.composedPath().find((node) => node instanceof HTMLElement && node.ariaExpanded !== null);
      const tree = model.getFileTreeContainer()?.shadowRoot;
      if (path !== undefined && tree !== null && tree !== undefined) {
        slide(tree, () => {
          const rows = tree.querySelectorAll<HTMLElement>("[data-item-path]");
          return new Map([...rows].map((row) => [row.dataset["itemPath"] ?? "", row]));
        });
      }
    };
    around.addEventListener("click", onPress, { capture: true });
    return () => {
      around.removeEventListener("click", onPress, { capture: true });
    };
  }, [model]);
  return box;
}
