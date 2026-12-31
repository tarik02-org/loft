import * as Effect from "effect/Effect";
import type { EnvironmentId } from "@loft/domain/Environment";
import { ENV, refOf } from "@loft/domain/Equipment";
import type * as Project from "@loft/domain/Project";
import type { Template, TemplateId } from "@loft/domain/Template";
import type { Thread } from "@loft/domain/Thread";
import type * as Zone from "@loft/domain/Zone";
import { Button } from "@loft/ui/button";
import { useClosedByBack } from "@loft/ui/closing";
import { ComposerControl } from "@loft/ui/ComposerControl";
import { DialogPresence } from "@loft/ui/dialogs";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { Sheet } from "@loft/ui/Sheet";
import { Tip } from "@loft/ui/Tip";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { cn } from "@loft/ui/utils";
import * as PosixPath from "@loft/utils/PosixPath";
import * as SearchWords from "@loft/utils/SearchWords";
import { CheckIcon, ChevronDownIcon, ChevronLeftIcon, FolderIcon, ServerIcon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import { FolderBrowser } from "#/components/folders/FolderBrowser.tsx";
import type { MainFolders } from "@loft/client/folders/mainFolders";
import { OwnFolders } from "#/components/folders/OwnFolders.tsx";
import { useOfferedTemplates } from "#/components/environments/newWays.ts";
import type { NewWay } from "#/components/environments/newWays.ts";
import { NewRows } from "#/components/equipment/NewRows.tsx";
import type { Making } from "#/components/equipment/NewRows.tsx";
import { PickerGroup } from "#/components/equipment/PickerGroup.tsx";
import { ROW } from "#/components/equipment/pickerRow.ts";
import { NewEnvironmentDialog } from "#/components/kit/laterDialogs.ts";
import { useEnvironmentChoice } from "@loft/client/choosing/environmentChoice";
import type { StartPlace } from "@loft/client/choosing/environmentChoice";
import type { OfThread } from "@loft/client/choosing/equipmentChoice";
import { STEP, stepAlong } from "@loft/ui/stepAlong";
import type { KnownEnvironment } from "@loft/client/equipment/environments";
import { machineState } from "@loft/client/equipment/machines";
import { useCreateMachine } from "@loft/client/queries/machines";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { folderName } from "@loft/client/files/folders";

export interface EnvironmentPickerProps {
  readonly value: StartPlace;
  /** The project's, once it has one. */
  readonly zoneId: Zone.ZoneId;
  /**
   * Where one made from a template belongs. None can be made before there is a project. Where that is inside of is not
   * chosen here: it would move with all in it.
   */
  readonly projectId?: Project.ProjectId;
  /** In which folder of each work begins. Without it, nobody is asked for one. */
  readonly folders?: MainFolders;
  /** For the message field of a thread: what is chosen is for that alone. */
  readonly ofThread?: OfThread & Pick<Thread, "id">;
  readonly onChange: (value: StartPlace) => void;
}

/** Environments and templates: more are searched. */
const MANY = 8;
const NONE: ReadonlyArray<Template> = [];

/** What the popup shows: all environments, or for one of them the folders chosen before, or all that it has. */
type Shown =
  | { readonly _tag: "Environments"; /** Whose folders were shown before. */ readonly from: EnvironmentId | undefined }
  | { readonly _tag: "Own" | "Browser"; readonly environmentId: EnvironmentId };
const AT_FIRST: Shown = { _tag: "Environments", from: undefined };

/** Where work is done: the environments that threads work with, and the folder of each in which it begins. */
export function EnvironmentPicker({ value, zoneId, projectId, folders, ofThread, onChange }: EnvironmentPickerProps) {
  const choice = useEnvironmentChoice({ value, zoneId, folders });
  const { attached, beginsIn, called, ownIn } = choice;
  const { environmentIds } = value;
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState<NewWay>();
  const [shown, setShown] = useState(AT_FIRST);
  const [query, setQuery] = useState("");
  /** Those that were attached as it was opened. The rows stay where they are while somebody presses them. */
  const [first, setFirst] = useState(environmentIds);

  const templates = useOfferedTemplates(zoneId);
  const making = useCreateMachine();
  /** What was made since it was opened, by the template. It stays there until then, so that no row moves. */
  const [made, setMade] = useState<ReadonlyMap<TemplateId, EnvironmentId>>(new Map());
  const isMadeNow = (id: EnvironmentId) => [...made.values()].includes(id);
  const makingOf = ({ id }: Template): Making | undefined => {
    const environmentId = made.get(id);
    if (environmentId !== undefined) {
      return { _tag: "Made", environment: choice.known(environmentId) };
    }
    if (making.variables?.templateId !== id) {
      return undefined;
    }
    return making.isPending
      ? { _tag: "Asked" }
      : making.error === null
        ? undefined
        : { _tag: "Failed", why: making.error.message };
  };
  const make = ({ id: templateId }: Template) => {
    if (projectId !== undefined && !making.isPending) {
      making.mutate(
        { templateId, projectId, ...(ofThread === undefined ? {} : { threadId: ofThread.id }) },
        {
          failed: SHOWN_HERE,
          onSuccess: ({ id }) => {
            setMade((before) => new Map([...before, [templateId, id]]));
          },
        },
      );
    }
  };

  const [one, ...others] = attached;

  const offered = choice.offered
    .filter(({ id }) => !isMadeNow(id))
    .toSorted((a, b) => Number(first.includes(b.id)) - Number(first.includes(a.id)));

  const toEnvironments = (from: EnvironmentId) => {
    setShown({ _tag: "Environments", from });
  };
  /** Nobody is asked for one where work does not begin. */
  const hasFolder = (id: EnvironmentId) =>
    folders?.ownIn(id) !== undefined &&
    environmentIds.includes(id) &&
    // One that is still made, or could not be, has none.
    choice.known(id).machine?.state !== "requested";
  const toFolders = (environmentId: EnvironmentId) => {
    setShown({ _tag: ownIn(environmentId).length === 0 ? "Browser" : "Own", environmentId });
  };
  const back = () => {
    if (shown._tag !== "Environments") {
      const { _tag, environmentId } = shown;
      if (_tag === "Browser" && ownIn(environmentId).length > 0) {
        setShown({ _tag: "Own", environmentId });
      } else {
        toEnvironments(environmentId);
      }
    }
  };
  const choose = (environmentId: EnvironmentId, path: string) =>
    Effect.map(folders?.choose(environmentId, path) ?? Effect.void, () => {
      toEnvironments(environmentId);
    });

  const drawn = () => {
    if (folders === undefined || shown._tag === "Environments") {
      return (
        <EnvironmentList
          offered={offered}
          attached={environmentIds}
          query={query}
          onQuery={setQuery}
          onToggle={(id) => {
            onChange(choice.toggled(id));
          }}
          templates={projectId === undefined ? NONE : templates}
          makingOf={makingOf}
          onMake={make}
          onWay={(way) => {
            setOpen(false);
            setCreating(way);
          }}
          ofThread={ofThread}
          onInto={(id) => {
            if (hasFolder(id)) {
              toFolders(id);
            }
          }}
          folderOf={(environment) =>
            hasFolder(environment.id) && (
              <FolderButton
                name={environment.name}
                path={beginsIn(environment)}
                isShort={environment.machine !== undefined}
                hasFocus={shown._tag === "Environments" && shown.from === environment.id}
                onPress={() => {
                  toFolders(environment.id);
                }}
              />
            )
          }
        />
      );
    }
    const { environmentId } = shown;
    const environment = choice.known(environmentId);
    const own = ownIn(environmentId);
    const main = own.find(({ isMain }) => isMain)?.path;
    const { leave } = folders;
    const title = folders.titleAt(environment.name);
    const head = <FoldersHead title={title} onBack={back} />;
    return (
      <div role="group" aria-label={title} className="flex max-h-[inherit] flex-col max-md:min-h-0 max-md:flex-1">
        {shown._tag === "Browser" ? (
          <FolderBrowser
            head={head}
            environmentId={environmentId}
            start={main === undefined ? undefined : PosixPath.parent(main)}
            leaveOut={own.map(({ path }) => path)}
            onChoose={(path) => choose(environmentId, path)}
          />
        ) : (
          <>
            {head}
            <OwnFolders
              own={own}
              none={
                leave && {
                  name: environment.folder === undefined ? "No folder" : folderName(environment.folder),
                  onNone: () => {
                    leave(environmentId);
                    toEnvironments(environmentId);
                  },
                }
              }
              onChoose={(path) => choose(environmentId, path)}
              onLook={() => {
                setShown({ _tag: "Browser", environmentId });
              }}
            />
          </>
        )}
      </div>
    );
  };

  const words = one === undefined ? "No environment" : called(one, folderName);
  const isPhone = useIsPhone();
  const isInFolders = shown._tag !== "Environments";
  useClosedByBack(isPhone && open && isInFolders, back);
  const begin = () => {
    setShown(AT_FIRST);
    setQuery("");
    setFirst(environmentIds);
    setMade(new Map());
  };
  const control = {
    size: "xs" as const,
    "aria-label": `Environments: ${one === undefined ? words : attached.map((each) => called(each, folderName)).join(", ")}`,
    className: "max-w-72",
    rowName: "Environment",
  };
  const said = (
    <>
      <ServerIcon className="size-3" />
      <span className="truncate">{words}</span>
      {others.length > 0 && (
        <span data-more="" className="shrink-0 text-muted-foreground tabular-nums">
          +{others.length}
        </span>
      )}
      <ChevronDownIcon className="size-3.5" />
    </>
  );
  return (
    <>
      {isPhone ? (
        <>
          <ComposerControl
            {...control}
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => {
              begin();
              setOpen(true);
            }}
          >
            {said}
          </ComposerControl>
          <Sheet isWhole={isInFolders} open={open} label="Environments" onOpenChange={setOpen}>
            {!isInFolders && <h2 className="shrink-0 px-5 pb-1 text-lg font-semibold">Environments</h2>}
            {drawn()}
            {!isInFolders && (
              <div className="px-3 pt-1">
                <Button
                  className="h-12 w-full text-base"
                  onClick={() => {
                    setOpen(false);
                  }}
                >
                  Done
                </Button>
              </div>
            )}
          </Sheet>
        </>
      ) : (
        <Popover
          open={open}
          onOpenChange={(next, details) => {
            if (!next && details.reason === "escape-key" && shown._tag !== "Environments") {
              details.cancel();
              back();
              return;
            }
            setOpen(next);
            if (next) {
              begin();
            }
          }}
        >
          <Tip
            whenCut={others.length === 0 && (one === undefined || beginsIn(one) === undefined)}
            says={one === undefined ? words : attached.map((each) => called(each, (path) => path)).join("\n")}
          >
            <PopoverTrigger render={<ComposerControl {...control} />}>{said}</PopoverTrigger>
          </Tip>
          <PopoverPopup
            padding="none"
            align="start"
            side="top"
            className={cn("max-w-[calc(100vw-2rem)]", folders === undefined ? "w-64" : "w-120")}
            onKeyDown={(event) => {
              if (shown._tag === "Environments") {
                stepAlong(event);
              } else if (event.key === "ArrowLeft" && event.target instanceof HTMLButtonElement) {
                back();
              }
            }}
          >
            {drawn()}
          </PopoverPopup>
        </Popover>
      )}
      <DialogPresence>
        {creating === undefined ? undefined : (
          <NewEnvironmentDialog
            way={creating}
            zoneId={zoneId}
            onSaved={({ id }) => {
              onChange({ ...value, environmentIds: [...environmentIds, id] });
            }}
            onClose={() => {
              setCreating(undefined);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}

interface EnvironmentListProps {
  readonly offered: ReadonlyArray<KnownEnvironment>;
  readonly attached: ReadonlyArray<EnvironmentId>;
  readonly query: string;
  readonly onQuery: (query: string) => void;
  readonly onToggle: (id: EnvironmentId) => void;
  readonly templates: ReadonlyArray<Template>;
  readonly makingOf: (template: Template) => Making | undefined;
  readonly onMake: (template: Template) => void;
  readonly onWay: (way: NewWay) => void;
  readonly ofThread: OfThread | undefined;
  /** Goes into the folders of one with a key, as into a submenu. */
  readonly onInto: (id: EnvironmentId) => void;
  /** At the end of a row: the way to the folders there. */
  readonly folderOf: (environment: KnownEnvironment) => ReactNode;
}

/** The environments that can be attached. A press on a row does that, or takes one away, and the list stays. */
function EnvironmentList({
  offered,
  attached,
  query,
  onQuery,
  onToggle,
  templates,
  makingOf,
  onMake,
  onWay,
  ofThread,
  onInto,
  folderOf,
}: EnvironmentListProps) {
  const isSearched = offered.length + templates.length > MANY;
  const words = SearchWords.of(isSearched ? query : "");
  const found = offered.filter(({ name }) => SearchWords.areIn(name, words));
  const foundTemplates = templates.filter(({ name }) => SearchWords.areIn(name, words));
  const isOfThread = (name: string) =>
    ofThread?.words.some(({ ref, isHere }) => isHere && ref === refOf(ENV, name)) === true;
  const [sandboxes = [], others = []] = [true, false].map((isMade) =>
    found.filter(({ machine }) => (machine !== undefined) === isMade),
  );
  const drawRow = (environment: KnownEnvironment) => {
    const { id, name, machine, isTurnedOff, canBeAsked } = environment;
    const isAttached = attached.includes(id);
    return (
      <div key={id} {...STEP} className="flex items-center gap-1">
        <button
          type="button"
          aria-pressed={isAttached}
          className={cn(ROW, "flex-1")}
          onClick={() => {
            onToggle(id);
          }}
          onKeyDown={({ key }) => {
            if (key === "ArrowRight") {
              onInto(id);
            }
          }}
        >
          <span
            aria-hidden
            className={cn(
              "grid size-4 shrink-0 place-items-center rounded-sm border",
              isAttached ? "border-primary bg-primary text-primary-foreground" : "border-input",
            )}
          >
            {isAttached && <CheckIcon className="size-3" />}
          </span>
          <span className="min-w-12 truncate">{name}</span>
          {/* Of one that is in this thread alone the button beside it says so. */}
          {isAttached && ofThread !== undefined && !isOfThread(name) && (
            <span className="shrink-0 text-xs text-muted-foreground max-sm:hidden">In this project</span>
          )}
          {isTurnedOff && <span className="shrink-0 text-xs text-muted-foreground">Turned off</span>}
          {/* One that sleeps wakes by itself as it is needed. */}
          {machine !== undefined && !canBeAsked && machineState(machine).tone !== "asleep" && (
            <span className="shrink-0 text-xs text-muted-foreground">{machineState(machine).word}</span>
          )}
        </button>
        {isAttached && isOfThread(name) && (
          <Button
            size="xs"
            variant="ghost-muted"
            aria-label={`Add to the project: ${name}`}
            className="shrink-0 font-normal pointer-coarse:h-10"
            onClick={() => {
              ofThread?.forProject.share(refOf(ENV, name));
            }}
          >
            Add to project
          </Button>
        )}
        {folderOf(environment)}
      </div>
    );
  };
  return (
    <div role="group" aria-label="Environments" className="flex max-h-[inherit] flex-col">
      {isSearched && (
        <input
          {...STEP}
          value={query}
          placeholder="Search"
          aria-label="Search environments"
          className="h-9 w-full shrink-0 border-b bg-transparent px-3 text-sm outline-none placeholder:text-placeholder max-md:h-12 max-md:px-5 max-md:text-base"
          onChange={(event) => {
            onQuery(event.currentTarget.value);
          }}
          onKeyDown={({ key, nativeEvent }) => {
            const [nearest] = [...others, ...sandboxes];
            const [template] = foundTemplates;
            if (key !== "Enter" || nativeEvent.isComposing || query === "") {
              return;
            }
            if (nearest !== undefined) {
              onToggle(nearest.id);
            } else if (template !== undefined && makingOf(template)?._tag !== "Made") {
              onMake(template);
            }
          }}
        />
      )}
      <div className="max-h-96 min-h-0 overflow-y-auto p-1 max-md:max-h-none max-md:px-2">
        {others.map(drawRow)}
        {sandboxes.length > 0 && (
          <PickerGroup title="Sandboxes" isAlone={others.length === 0}>
            {sandboxes.map(drawRow)}
          </PickerGroup>
        )}
        {found.length === 0 && foundTemplates.length === 0 && isSearched && (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">No results</p>
        )}
        <NewRows
          templates={foundTemplates}
          makingOf={makingOf}
          onMake={onMake}
          onWay={onWay}
          isAlone={found.length === 0 && !isSearched}
        />
      </div>
    </div>
  );
}

interface FolderButtonProps {
  /** Of the environment. */
  readonly name: string;
  /** Where work begins there; nothing if nobody has said it. */
  readonly path: string | undefined;
  /** Whether it is only a sign while there is none: the names of sandboxes are long, and differ at their end. */
  readonly isShort: boolean;
  /** Whether one comes back to it. */
  readonly hasFocus: boolean;
  readonly onPress: () => void;
}

const FolderButton = ({ name, path, isShort, hasFocus, onPress }: FolderButtonProps) => (
  <Button
    size="sm"
    variant="ghost-muted"
    autoFocus={hasFocus}
    aria-label={path === undefined ? `Choose a folder on ${name}` : `Folder on ${name}: ${folderName(path)}`}
    title={path ?? (isShort ? "Choose a folder" : undefined)}
    className="max-w-1/2 min-w-0 shrink-0 text-sm font-normal pointer-coarse:h-10"
    onClick={onPress}
  >
    <FolderIcon />
    {(path !== undefined || !isShort) && (
      <span className="truncate">{path === undefined ? "Choose a folder" : folderName(path)}</span>
    )}
  </Button>
);

interface FoldersHeadProps {
  readonly title: string;
  readonly onBack: () => void;
}

/** Over the folders of one environment, which are in place of all environments. */
const FoldersHead = ({ title, onBack }: FoldersHeadProps) => (
  <button
    type="button"
    aria-label={`Back from: ${title}`}
    className="flex h-8 w-full shrink-0 cursor-pointer items-center gap-1.5 border-b px-2 text-start text-xs font-medium text-muted-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent pointer-coarse:h-10 max-md:h-12 max-md:gap-2 max-md:px-4 max-md:text-base max-md:text-foreground"
    onClick={onBack}
  >
    <ChevronLeftIcon aria-hidden className="size-3.5 shrink-0" />
    <span className="truncate">{title}</span>
  </button>
);
