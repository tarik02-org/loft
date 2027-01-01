import type { Arrangement } from "@loft/domain/Glance";
import type { ReactNode } from "react";
import { arranged, isUsual, moved, stepped, USUAL_ARRANGEMENT, withShown } from "@loft/domain/Glance";
import type { Project } from "@loft/domain/Project";
import { Button } from "@loft/ui/button";
import { Override, SectionSource } from "@loft/ui/settingsLayout";
import { slide } from "@loft/ui/slide";
import { Switch } from "@loft/ui/switch";
import { cn } from "@loft/ui/utils";
import { GripVerticalIcon } from "lucide-react";
import { useId, useRef } from "react";

import { SortableList, useKeptFocus, useSorted } from "@loft/ui/dragging";
import { useDrawn } from "@loft/ui/useDrawn";
import type { SetDrawn } from "@loft/ui/useDrawn";
import { useBlocks } from "#/components/glance/useBlocks.tsx";
import type { Block } from "#/components/glance/useBlocks.tsx";
import { useArrangement } from "@loft/client/glance/useArrangement";

interface BlockChoicesProps {
  readonly arrangement: Arrangement;
  readonly change: (next: Arrangement) => void;
  readonly children?: ReactNode;
}

/** All blocks, even those that are hidden or have nothing to say now. */
export function BlockChoices({ arrangement, change, children }: BlockChoicesProps) {
  const blocks = useBlocks();
  const list = useRef<HTMLUListElement>(null);
  const { drawn, setDrawn } = useDrawn();
  const all = arranged(blocks, arrangement);
  const ids = all.map(({ block: { id } }) => id);
  const move = (next: typeof arrangement) => {
    if (list.current !== null) {
      slide(list.current, () => drawn.current);
    }
    change(next);
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
      <SortableList
        items={all}
        idOf={({ block }) => block.id}
        onMove={(id, target) => {
          change(moved(blocks, arrangement, id, target));
        }}
      >
        {(items) => (
          <ul ref={list} aria-label="Blocks">
            {items.map(({ block, isHidden }) => (
              <Item
                key={block.id}
                block={block}
                isShown={!isHidden}
                setDrawn={setDrawn}
                onShow={(isShown) => {
                  change(withShown(arrangement, block.id, isShown));
                }}
                onStep={(by) => {
                  move(stepped(blocks, arrangement, block.id, { by, among: ids }));
                }}
              />
            ))}
          </ul>
        )}
      </SortableList>
      <div className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1 px-2 text-xs text-muted-foreground">
        {children}
        {!isUsual(arrangement) && (
          <Button
            size="xs"
            variant="ghost-muted"
            className="ms-auto"
            onClick={() => {
              move(USUAL_ARRANGEMENT);
            }}
          >
            Use default layout
          </Button>
        )}
      </div>
    </div>
  );
}

/** Inline changes can be kept for just this project. */
export function ArrangeList({ project }: { readonly project: Project }) {
  const { arrangement, home, isOwn, from, change, giveUp } = useArrangement(project);
  const ownId = useId();
  return (
    <>
      {from?.kind === "preset" && <SectionSource title="Glance" from={from} />}
      <Override from={from}>
        <BlockChoices arrangement={arrangement} change={change}>
          {home !== undefined && (
            <label htmlFor={ownId} className="flex cursor-pointer items-center gap-2">
              <Switch
                id={ownId}
                size="sm"
                checked={isOwn}
                onCheckedChange={(own) => {
                  if (own) {
                    change(arrangement, true);
                  } else {
                    giveUp();
                  }
                }}
              />
              <span className="max-w-40 truncate">Only in {home.name}</span>
            </label>
          )}
          {from?.kind === "project" && <span className="truncate">From {from.name}</span>}
        </BlockChoices>
      </Override>
    </>
  );
}

interface ItemProps {
  readonly block: Block;
  readonly isShown: boolean;
  readonly setDrawn: SetDrawn;
  readonly onShow: (isShown: boolean) => void;
  readonly onStep: (by: 1 | -1) => void;
}

function Item({ block: { id, title, icon: Icon }, isShown, setDrawn, onShow, onStep }: ItemProps) {
  const { setItem, style, setHandle, listeners } = useSorted(id);
  const { setKept, keepFocus } = useKeptFocus();
  return (
    <li
      ref={(element) => {
        setItem(element);
        setDrawn(id, element);
      }}
      className="flex h-8 items-center gap-2 pe-2 text-[0.8125rem] pointer-coarse:h-10"
      style={style}
    >
      <button
        ref={(element) => {
          setKept(element);
          setHandle(element);
        }}
        type="button"
        aria-label={`Move ${title}`}
        aria-keyshortcuts="ArrowUp ArrowDown"
        className="grid h-full w-6 shrink-0 cursor-grab touch-none place-items-center rounded-sm text-muted-foreground/70 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:w-9"
        onKeyDown={(event) => {
          const by = { ArrowUp: -1 as const, ArrowDown: 1 as const }[event.key];
          if (by !== undefined) {
            event.preventDefault();
            keepFocus();
            onStep(by);
          }
        }}
        {...listeners}
      >
        <GripVerticalIcon aria-hidden className="size-3.5" />
      </button>
      <Icon aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground", !isShown && "opacity-50")} />
      <span className={cn("min-w-0 flex-1 truncate", !isShown && "text-muted-foreground")}>{title}</span>
      <Switch size="sm" aria-label={`Show ${title}`} checked={isShown} onCheckedChange={onShow} />
    </li>
  );
}
