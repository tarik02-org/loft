import { arranged, moved, stepped, withShown } from "@loft/domain/Glance";
import type { Project } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import { useViewSet } from "@loft/plugin/client/view";
import { MenuButton } from "@loft/ui/ContextMenu";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { BlockContext } from "@loft/ui/glance";
import { within } from "@loft/ui/kept";
import { slide } from "@loft/ui/slide";
import { EyeOffIcon, GripVerticalIcon, ListIcon, LockKeyholeIcon } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent } from "react";

import { useInFront } from "#/dock/panel.ts";
import { BlockBoundary } from "#/components/glance/BlockBoundary.tsx";
import { useArrangement } from "@loft/client/glance/useArrangement";
import { useBlocks } from "#/components/glance/useBlocks.tsx";
import type { Block } from "#/components/glance/useBlocks.tsx";
import { SortableList, useKeptFocus, useSorted } from "@loft/ui/dragging";
import { useDrawn } from "@loft/ui/useDrawn";
import type { SetDrawn } from "@loft/ui/useDrawn";

interface BlockListProps {
  readonly thread: Thread;
  readonly project: Project;
  readonly onArrange: () => void;
}

/** The blocks beside a thread as the person has arranged them. Each says by itself whether it has anything to say. */
export function BlockList({ thread, project, onArrange }: BlockListProps) {
  const blocks = useBlocks();
  const { arrangement, home, isOwn, change, from } = useArrangement(project);
  const isLocked = from?.enforced === true;
  const list = useRef<HTMLDivElement>(null);
  const { drawn, setDrawn } = useDrawn();
  const shown = arranged(blocks, arrangement).filter(({ isHidden }) => !isHidden);
  /** Those that have something to say, by their IDs and in their order: the others are not seen. */
  const seenNow = (): ReadonlyMap<string, HTMLElement> =>
    new Map(
      shown.flatMap(({ block: { id } }) => {
        const element = drawn.current.get(id);
        return element === undefined || element.offsetHeight === 0 ? [] : [[id, element] as const];
      }),
    );

  const move = (next: typeof arrangement) => {
    if (list.current !== null) {
      slide(list.current, seenNow);
    }
    change(next);
  };
  const step = (id: string, by: 1 | -1) => {
    move(stepped(blocks, arrangement, id, { by, among: [...seenNow().keys()] }));
  };
  const entriesOf = ({ id }: Block): ReadonlyArray<MenuEntry> => [
    !isLocked && {
      label: "Hide",
      icon: EyeOffIcon,
      onSelect: () => {
        change(withShown(arrangement, id, false));
      },
    },
    !isLocked &&
      home !== undefined &&
      !isOwn && {
        label: `Hide only in ${home.name}`,
        icon: EyeOffIcon,
        onSelect: () => {
          change(withShown(arrangement, id, false), true);
        },
      },
    "separator",
    { label: "Arrange…", icon: ListIcon, onSelect: onArrange },
  ];
  return (
    <SortableList
      items={shown}
      idOf={({ block }) => block.id}
      onMove={(id, target) => {
        change(moved(blocks, arrangement, id, target));
      }}
    >
      {(all) => (
        <div ref={list} className="grid grid-cols-[minmax(0,1fr)] gap-1.5 p-1">
          {all.map(({ block }) => (
            <BlockPlace
              key={block.id}
              block={block}
              thread={thread}
              project={project}
              setDrawn={setDrawn}
              entriesOf={entriesOf}
              onStep={isLocked ? undefined : step}
            />
          ))}
        </div>
      )}
    </SortableList>
  );
}

interface BlockPlaceProps extends Omit<BlockListProps, "onArrange"> {
  readonly block: Block;
  readonly setDrawn: SetDrawn;
  readonly entriesOf: (block: Block) => ReadonlyArray<MenuEntry>;
  readonly onStep: ((id: string, by: 1 | -1) => void) | undefined;
}

function BlockPlace({ block, thread, project, setDrawn, entriesOf, onStep }: BlockPlaceProps) {
  const { id, title, body: Body } = block;
  const { setItem, style, setHandle, listeners } = useSorted(id);
  const { setKept, keepFocus } = useKeptFocus();
  const open = useViewSet("glance");
  /** What the block itself offers. */
  const offered = useRef(new Set<() => ReadonlyArray<MenuEntry>>());
  // Blocks offer their entries in effects, which go by it.
  const offer = useCallback((entries: () => ReadonlyArray<MenuEntry>) => {
    offered.current.add(entries);
    return () => {
      offered.current.delete(entries);
    };
  }, []);
  const isInSight = useInFront();
  const place = useMemo(() => ({ folds: within(open, id), offer, isInSight }), [open, id, offer, isInSight]);
  const [entries, setEntries] = useState<ReadonlyArray<MenuEntry>>([]);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  // Asked when it opens. What closes keeps its items until it is out of sight.
  const showMenu = () => {
    setEntries([...[...offered.current].flatMap((ask) => ask()), "separator", ...entriesOf(block)]);
    setIsMenuOpen(true);
  };
  // One menu for both buttons of the mouse. A context menu around it would take the menus of rows for its own.
  const onContextMenu = (event: MouseEvent<HTMLElement>) => {
    // What a row opens elsewhere on the page comes up to here too.
    const isHere = event.target instanceof Node && event.currentTarget.contains(event.target);
    // Shift brings the browser's, and a row may have had one of its own.
    if (isHere && !event.shiftKey && !event.defaultPrevented) {
      event.preventDefault();
      showMenu();
    }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const by = event.altKey ? { ArrowUp: -1 as const, ArrowDown: 1 as const }[event.key] : undefined;
    if (by !== undefined) {
      event.preventDefault();
      event.stopPropagation();
      keepFocus();
      onStep?.(id, by);
    }
  };
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the button in it opens the same menu
    <section
      ref={(element) => {
        setItem(element);
        setDrawn(id, element);
      }}
      aria-label={title}
      onContextMenu={onContextMenu}
      // It is there only while its view draws something, which is known before anything is seen.
      className="group/block relative ps-3.5 has-[>[data-view]:empty]:hidden pointer-coarse:ps-6"
      style={style}
    >
      <MenuButton
        entries={entries}
        open={isMenuOpen}
        // By itself it opens as the button goes down, which may also begin a drag.
        onOpenChange={(isOpen) => {
          if (!isOpen) {
            setIsMenuOpen(false);
          }
        }}
        align="start"
        render={
          <button
            ref={(button) => {
              setKept(button);
              setHandle(button);
            }}
            type="button"
            aria-label={`${title}: ${onStep === undefined ? "menu" : "move or hide"}`}
            aria-keyshortcuts={onStep === undefined ? undefined : "Alt+ArrowUp Alt+ArrowDown"}
            className="absolute start-0 top-0 z-1 grid h-7 w-3.5 cursor-grab touch-none place-items-center rounded-sm text-muted-foreground/70 opacity-0 outline-none group-focus-within/block:opacity-100 group-hover/block:opacity-100 focus-visible:ring-2 focus-visible:ring-ring data-popup-open:opacity-100 pointer-coarse:h-9 pointer-coarse:w-6 pointer-coarse:opacity-60"
            onClick={showMenu}
            {...(onStep === undefined ? { style: { cursor: "pointer" } } : { onKeyDown, ...listeners })}
          />
        }
      >
        {onStep === undefined ? (
          <LockKeyholeIcon aria-hidden className="size-3" />
        ) : (
          <GripVerticalIcon aria-hidden className="size-3" />
        )}
      </MenuButton>
      <div data-view="">
        <BlockBoundary block={block}>
          <BlockContext value={place}>
            <Body thread={thread} project={project} />
          </BlockContext>
        </BlockBoundary>
      </div>
    </section>
  );
}
