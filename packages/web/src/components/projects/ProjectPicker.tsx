import type * as Project from "@loft/domain/Project";
import { byId } from "@loft/domain/projectTree";
import { Badge } from "@loft/ui/badge";
import { Button } from "@loft/ui/button";
import { cn } from "@loft/ui/utils";
import { CheckIcon, ChevronDownIcon, CircleDashedIcon, FolderKanbanIcon, PlusIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
import type { ReactElement } from "react";

import { useProjects } from "@loft/client/queries/lists";
import { ComposerControl } from "@loft/ui/ComposerControl";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { SearchField, SearchList, SearchRow, SearchRows } from "@loft/ui/SearchList";
import { Sheet } from "@loft/ui/Sheet";
import { Tip } from "@loft/ui/Tip";
import { bringsKeyboard, useIsPhone } from "@loft/ui/useIsPhone";
import { newChoiceOf, projectsFound } from "@loft/client/projects/projectChoices";
import { fullName, pathOf } from "@loft/client/projects/threadList";

/** The row for what is inside of no project. */
const NOTHING = "nothing";
/** The row for one that there is not yet. */
const NEW = "new";

/** More are found by their names. */
const SHOWN = 40;

const ROW =
  "flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-start text-sm outline-none data-highlighted:bg-accent max-md:min-h-12 max-md:gap-3 max-md:px-3 max-md:text-base";
const FIELD =
  "h-9 w-full shrink-0 border-b bg-transparent px-3 text-sm outline-none placeholder:text-placeholder max-md:h-12 max-md:px-5 max-md:text-base";

/** Before the names on a phone. */
const MARK = "size-5 shrink-0 text-muted-foreground md:hidden";

/** Where a list also takes the name of a project that there is not yet. */
interface Naming {
  /** What it would be directly inside of. */
  readonly parentId: Project.ProjectId | null;
  /** The name that was taken last. */
  readonly name: string | undefined;
  readonly onName: (name: string) => void;
}

interface ProjectListProps {
  /** Those that can be chosen; all without it. */
  readonly projects?: ReadonlyArray<Project.Project>;
  /** Stands before all others, as somebody came with it. */
  readonly first?: Project.ProjectId | undefined;
  /** What no project is called here; without it one has to be chosen. */
  readonly none?: string | undefined;
  readonly value: Project.ProjectId | null | undefined;
  readonly naming?: Naming | undefined;
  readonly onPick: (id: Project.ProjectId | null) => void;
  /** For the found ones. They keep their place then, also while there are none. */
  readonly className?: string;
}

/** Projects to choose one from, the last ones used first, with a search. */
export function ProjectList({ projects, first, none, value, naming, onPick, className }: ProjectListProps) {
  const all = useProjects();
  const [query, setQuery] = useState("");
  const fitting = projectsFound(all, projects ?? all, query);
  const found = [...fitting.filter(({ id }) => id === first), ...fitting.filter(({ id }) => id !== first)];
  const options = [
    ...(none === undefined || query.trim() !== "" ? [] : [{ id: null, name: none, within: "" }]),
    ...found.slice(0, SHOWN),
  ];
  const fresh = naming && newChoiceOf(all, query, naming.parentId);
  const label = naming === undefined ? "Search projects" : "Find a project or name a new one";
  return (
    <div className="flex min-h-0 flex-col max-md:flex-1">
      <SearchList
        items={[...options.map(({ id }) => id ?? NOTHING), ...(fresh === undefined ? [] : [NEW])]}
        words={query}
        onWords={setQuery}
      >
        <SearchField autoFocus={!bringsKeyboard()} aria-label={label} placeholder={label} className={FIELD} />
        <SearchRows aria-label="Projects" className="flex min-h-0 flex-col max-md:flex-1">
          {(options.length > 0 || fresh === undefined || className !== undefined) && (
            <div role="presentation" className={cn("max-h-72 overflow-y-auto p-1", className)}>
              {options.map(({ id, name, within }) => (
                <SearchRow
                  key={id ?? NOTHING}
                  value={id ?? NOTHING}
                  aria-selected={id === value}
                  className={cn(ROW, id === value && "font-medium max-md:bg-chosen")}
                  onClick={() => {
                    onPick(id);
                  }}
                >
                  {id === null ? (
                    <CircleDashedIcon aria-hidden className={MARK} />
                  ) : (
                    <FolderKanbanIcon aria-hidden className={MARK} />
                  )}
                  <span className="min-w-0 flex-1 truncate">{name}</span>
                  {within !== "" && <span className="max-w-1/2 truncate text-xs text-muted-foreground">{within}</span>}
                  {id === value && <CheckIcon aria-hidden className="size-5 shrink-0 md:hidden" />}
                </SearchRow>
              ))}
              {options.length === 0 && (
                <p className="px-2 py-6 text-center text-sm text-muted-foreground">No results</p>
              )}
              {found.length > SHOWN && (
                <p className="px-2 py-1.5 text-xs text-muted-foreground">
                  {found.length - SHOWN} more, found by their names
                </p>
              )}
            </div>
          )}
          {fresh !== undefined && (
            <div role="presentation" className={cn("shrink-0 p-1", options.length > 0 && "border-t")}>
              <SearchRow
                value={NEW}
                aria-selected={fresh.name === naming?.name}
                className={cn(ROW, "items-start")}
                onClick={() => {
                  naming?.onName(fresh.name);
                }}
              >
                <PlusIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
                <span className="grid min-w-0 flex-1">
                  <span className="wrap-anywhere">
                    Create “{fresh.name}”{fresh.inside !== undefined && ` inside ${fresh.inside}`}
                  </span>
                  {fresh.isTaken && (
                    <span className="text-xs text-muted-foreground">There is one with this name already</span>
                  )}
                </span>
              </SearchRow>
            </div>
          )}
        </SearchRows>
      </SearchList>
    </div>
  );
}

interface ProjectPickerProps extends Omit<ProjectListProps, "className" | "first" | "naming"> {
  readonly side?: "top" | "bottom";
  readonly naming?: NamingHere | undefined;
}

/** For who starts something, and may name a project for it. */
export interface NamingHere extends Naming {
  /** Takes the name away again. */
  readonly onClear: () => void;
  /** Where one goes on once something is chosen. */
  readonly next: () => HTMLElement | undefined;
}

/** What something is inside of, where a message or a form says it. */
export function ProjectPicker({ side = "top", value, naming, onPick, ...list }: ProjectPickerProps): ReactElement {
  const projects = useProjects();
  const [open, setIsOpen] = useState(false);
  /** Whether one goes on with the message after it, and not where one came from. */
  const goesOn = useRef(false);
  const setOpen = (next: boolean) => {
    setIsOpen(next);
    if (next) {
      goesOn.current = false;
    }
  };
  const choose = () => {
    goesOn.current = true;
    setOpen(false);
  };
  const place = value === null || value === undefined ? undefined : fullName(byId(projects), value);
  const name = naming?.name;
  const shown =
    name === undefined
      ? (place ?? (list.none ?? "").toLowerCase())
      : pathOf(place === undefined ? [name] : [place, name]);
  // What is started has a project of its own in any case, which is called after the message without a name.
  const how = naming !== undefined && name === undefined && place !== undefined ? "New inside" : "In";
  const isPhone = useIsPhone();
  const control = {
    size: "xs" as const,
    "aria-label": `${how}: ${shown}${name === undefined ? "" : ", a new project"}`,
    className: cn("min-w-0", name === undefined && "max-w-64"),
  };
  const said = (
    <>
      <FolderKanbanIcon className="size-3" />
      {name === undefined ? (
        <>
          {/* One text, as both go where there is little room. */}
          <span className="truncate">
            <span className="text-muted-foreground">{how}</span> {shown}
          </span>
          <ChevronDownIcon className="size-3.5" />
        </>
      ) : (
        <>
          <span className="text-muted-foreground">In</span>
          {/* No `truncate`: where there is little room, such names are left out, and this one is told nowhere else. */}
          <span className="max-w-48 overflow-hidden text-ellipsis whitespace-nowrap">{shown}</span>
          <Badge size="sm" variant="info">
            New
          </Badge>
        </>
      )}
    </>
  );
  const projectList = (
    <ProjectList
      {...list}
      {...(isPhone ? { className: "max-h-none min-h-0 flex-1" } : {})}
      value={name === undefined ? value : undefined}
      naming={
        naming && {
          ...naming,
          onName: (next) => {
            choose();
            naming.onName(next);
          },
        }
      }
      onPick={(id) => {
        choose();
        onPick(id);
      }}
    />
  );
  return (
    <span className="inline-flex items-center">
      {isPhone ? (
        <>
          <ComposerControl
            {...control}
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => {
              setOpen(true);
            }}
          >
            {said}
          </ComposerControl>
          <Sheet isWhole open={open} label="Project" onOpenChange={setOpen}>
            <h2 className="shrink-0 px-5 pb-1 text-lg font-semibold">Project</h2>
            {projectList}
          </Sheet>
        </>
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <Tip
            whenCut={name === undefined}
            says={name === undefined ? shown : `${shown}\nCreated with the first message`}
          >
            <PopoverTrigger render={<ComposerControl {...control} />}>{said}</PopoverTrigger>
          </Tip>
          <PopoverPopup
            padding="none"
            width={naming === undefined ? "sm" : "md"}
            align="start"
            side={side}
            finalFocus={() => (goesOn.current ? (naming?.next() ?? true) : true)}
          >
            {projectList}
          </PopoverPopup>
        </Popover>
      )}
      {name !== undefined && (
        <Button
          size="icon-micro"
          variant="ghost-muted"
          aria-label={`No new project “${name}”`}
          className="-ms-1"
          onClick={() => {
            naming?.onClear();
            // The button goes with the name.
            naming?.next()?.focus();
          }}
        >
          <XIcon />
        </Button>
      )}
    </span>
  );
}
