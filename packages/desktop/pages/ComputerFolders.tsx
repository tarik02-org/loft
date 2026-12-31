import type { ComputerRules, FolderAccess } from "@loft/domain/Computer";
import { Button } from "@loft/ui/button";
import { ContextMenu, MenuButton } from "@loft/ui/ContextMenu";
import { DragBetween, useDraggedBetween, useDropPlace } from "@loft/ui/dragging";
import { EllipsisIcon, PlusIcon, XIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

import type { ChosenFolder } from "../src/contract.ts";
import { GROUPS, put, putChosen, shortPath, withoutFolder } from "./chosenFolders.ts";
import type { Put } from "./chosenFolders.ts";

type Folders = ComputerRules["folders"];

/** Of those with no access so many are in sight: a home folder brings more. */
const FEW = 5;

const accessOf = (place: string): FolderAccess | undefined => GROUPS.find(([access]) => access === place)?.[0];

interface ComputerFoldersProps {
  readonly folders: Folders;
  readonly home: string;
  /** Whether something can be closed within a folder. */
  readonly closes: boolean;
  readonly onChange: (folders: Folders) => void;
  /** Has the person choose one more. */
  readonly onChoose: (use: (chosen: ChosenFolder) => void) => void;
}

/** Where agents can work, by what they can do there. */
export function ComputerFolders({ folders, home, closes, onChange, onChoose }: ComputerFoldersProps) {
  const [dragged, setDragged] = useState<{ readonly path: string; readonly over: FolderAccess | undefined }>();
  /** Why a group did not take something. */
  const [refusal, setRefusal] = useState<{ readonly access: FolderAccess; readonly why: string }>();
  /** What was moved last, which stays in sight, and whether that was by its menu. */
  const [moved, setMoved] = useState<{ readonly path: string; readonly byMenu: boolean }>();
  const groups = GROUPS.filter(([access]) => closes || access !== "none");

  const wouldBe =
    dragged?.over === undefined ? undefined : put(folders, { path: dragged.path, access: dragged.over }, home);
  // As it would be if it were let go of now.
  const shown = wouldBe?.why === undefined ? (wouldBe?.folders ?? folders) : folders;
  const refused =
    dragged?.over !== undefined && wouldBe?.why !== undefined
      ? { access: dragged.over, why: wouldBe.why }
      : dragged === undefined
        ? refusal
        : undefined;

  const change = (next: Folders) => {
    setRefusal(undefined);
    onChange(next);
  };
  const take = (access: FolderAccess, done: Put) => {
    if (done.why === undefined) {
      change(done.folders);
    } else {
      setRefusal({ access, why: done.why });
    }
  };

  return (
    <section aria-label="Folders" className="grid gap-2">
      <h2 className="text-sm font-medium">Folders</h2>
      <DragBetween
        onOver={(path, place) => {
          setRefusal(undefined);
          setMoved({ path, byMenu: false });
          setDragged({ path, over: place === undefined ? undefined : accessOf(place) });
        }}
        onEnd={(isDropped) => {
          setDragged(undefined);
          if (isDropped && dragged?.over !== undefined && wouldBe !== undefined) {
            take(dragged.over, wouldBe);
          }
        }}
      >
        {groups.map(([access, name]) => (
          <Group
            key={access}
            access={access}
            name={name}
            home={home}
            paths={shown.flatMap((one) => (one.access === access ? [one.path] : []))}
            kept={moved?.path}
            refusal={refused?.access === access ? refused.why : undefined}
            onAdd={() => {
              onChoose((chosen) => {
                if (chosen._tag === "Chosen") {
                  setMoved({ path: chosen.folders[0]?.path ?? "", byMenu: false });
                  take(access, putChosen(folders, chosen.folders, access, home));
                } else if (chosen._tag === "Problem") {
                  setRefusal({ access, why: chosen.words });
                }
              });
            }}
            rowOf={(path) => (
              <Row
                key={path}
                path={path}
                name={shortPath(path, home)}
                isJustMoved={moved?.byMenu === true && moved.path === path}
                moves={groups
                  .filter(([other]) => other !== access)
                  .map(([other, title]) => ({
                    label: `Move to ${title}`,
                    onSelect: () => {
                      setMoved({ path, byMenu: true });
                      take(other, put(folders, { path, access: other }, home));
                    },
                  }))}
                onRemove={() => {
                  change(withoutFolder(folders, path));
                }}
              />
            )}
          />
        ))}
      </DragBetween>
    </section>
  );
}

interface GroupProps {
  readonly access: FolderAccess;
  readonly name: string;
  readonly home: string;
  readonly paths: ReadonlyArray<string>;
  /** This one is always in sight. */
  readonly kept: string | undefined;
  readonly refusal: string | undefined;
  readonly onAdd: () => void;
  readonly rowOf: (path: string) => React.ReactNode;
}

function Group({ access, name, paths, kept, refusal, onAdd, rowOf }: GroupProps) {
  const [isWhole, setIsWhole] = useState(false);
  const setPlace = useDropPlace(access);
  const inSight = isWhole || access !== "none" ? paths : paths.filter((path, index) => index < FEW || path === kept);
  const more = paths.length - inSight.length;
  return (
    <div ref={setPlace} role="group" aria-label={name} className="rounded-xl border bg-card p-1">
      <div className="flex min-h-7 items-center gap-3 px-2">
        <h3 className="shrink-0 text-xs font-medium text-muted-foreground">{name}</h3>
        <p role="status" className="min-w-0 text-xs break-words text-warning-foreground">
          {refusal}
        </p>
      </div>
      {inSight.length > 0 && <ul>{inSight.map(rowOf)}</ul>}
      <div className="flex items-center gap-1">
        {more > 0 && (
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => {
              setIsWhole(true);
            }}
          >
            Show {more} more
          </Button>
        )}
        <Button size="xs" variant="ghost-muted" aria-label={`Add to ${name}`} onClick={onAdd}>
          <PlusIcon />
          Add…
        </Button>
      </div>
    </div>
  );
}

interface RowProps {
  readonly path: string;
  readonly name: string;
  /** Whether the person has moved it by its menu, which has the keyboard then. */
  readonly isJustMoved: boolean;
  readonly moves: ReadonlyArray<{ readonly label: string; readonly onSelect: () => void }>;
  readonly onRemove: () => void;
}

function Row({ path, name, isJustMoved, moves, onRemove }: RowProps) {
  const { setItem, listeners, style } = useDraggedBetween(path);
  const menu = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (isJustMoved) {
      menu.current?.focus();
    }
  }, [isJustMoved]);
  return (
    <li>
      <ContextMenu
        entries={() => moves}
        render={
          <div
            ref={setItem}
            style={style}
            {...listeners}
            className="group/folder flex min-h-8 cursor-grab items-center gap-1 rounded-lg ps-2 pe-1 hover:bg-accent/50"
          />
        }
      >
        <span className="min-w-0 flex-1 font-mono text-xs break-all">{name}</span>
        <MenuButton
          entries={moves}
          render={
            <Button
              ref={menu}
              size="icon-xs"
              variant="ghost-muted"
              aria-label={`Move ${name}`}
              className="opacity-0 group-hover/folder:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100 pointer-coarse:opacity-100"
            />
          }
        >
          <EllipsisIcon />
        </MenuButton>
        <Button size="icon-xs" variant="ghost-muted" aria-label={`Remove ${name}`} title="Remove" onClick={onRemove}>
          <XIcon />
        </Button>
      </ContextMenu>
    </li>
  );
}
