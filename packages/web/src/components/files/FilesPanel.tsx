import { attachedIn } from "@loft/client/equipment/environments";
import { useReadFoldersAgain } from "@loft/client/queries/environmentFiles";
import { useWorkspaceFiles } from "@loft/client/queries/files";
import { useEnvironments } from "@loft/client/queries/lists";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { FileAddress } from "@loft/domain/FilePlace";
import type * as Project from "@loft/domain/Project";
import { useView, useViewRef, useViewSet } from "@loft/plugin/client/view";
import { ListOutline } from "@loft/ui/Outline";
import { ContextMenu } from "@loft/ui/ContextMenu";
import { Anchor } from "@loft/ui/anchor";
import { Button } from "@loft/ui/button";
import { useSettledDown } from "@loft/ui/useSettledDown";
import * as Schema from "effect/Schema";

import { AsleepNotice } from "#/components/environments/EnvironmentState.tsx";
import { TrustOffer } from "#/components/environments/TrustOffer.tsx";
import { FilesHead } from "@loft/ui/FilesHead";
import { Found } from "#/components/files/Found.tsx";
import { MarkedTree } from "#/components/files/MarkedTree.tsx";
import { WithoutFolder } from "@loft/ui/WithoutFolder";
import { homeEntry, otherEntries, rowEntries } from "#/components/files/rowMenus.ts";
import { useChosenRow } from "@loft/client/files/useChosenRow";
import { useFileActions } from "#/components/files/useFileActions.tsx";
import { useFileDrop } from "#/components/files/useFileDrop.ts";
import { useFileSelection } from "#/components/files/useFileSelection.ts";
import { useFolderTree } from "@loft/client/files/useFolderTree";
import { usePlaces } from "@loft/client/files/usePlaces";
import type { Press } from "@loft/client/tabs/placement";
import { wantedFolder } from "#/dock/wanted.ts";
import { carry } from "@loft/plugin/kit/carried";
import { folderKey, placesShown, rowAt, treePathOf } from "@loft/client/files/filePlaces";
import { addressOf, carriedRows, uploadFolder } from "@loft/client/files/fileRows";
import type { FilesShown } from "@loft/client/files/fileRows";
import { withoutFolder } from "@loft/client/files/folders";

const without = (all: ReadonlySet<string>, gone: ReadonlyArray<string>): ReadonlySet<string> =>
  new Set([...all].filter((one) => !gone.includes(one)));

interface FilesPanelProps {
  readonly project: Project.Project;
  /** Whether it is in sight: environments are asked only then. */
  readonly shown: boolean;
  /** The file that the person sees in a tab of its own. */
  readonly current: FileAddress | undefined;
}

/** The files of a project: where it works in environments, and what it keeps on the server. */
export function FilesPanel({ project, shown, current }: FilesPanelProps) {
  const { id: projectId, environmentIds } = project;
  const environments = useEnvironments();
  const { places: all, isKnown, error: unknown } = usePlaces(project);
  /** The environments whose home folder somebody wants to see. */
  const { names: homes, set: setHomes } = useViewSet("homes");
  const places = placesShown(all, homes);
  const homeless = withoutFolder(
    attachedIn(environments, environmentIds),
    all.flatMap(({ own }) => (own === undefined ? [] : [own])),
  );
  const files = useWorkspaceFiles(projectId, shown);
  const readAgain = useReadFoldersAgain(projectId);
  const selection = useFileSelection(places);
  const [filter, setFilter] = useView("filter", Schema.String, "");
  const kept = useViewRef("scroll", Anchor);

  const { labels, shared, stateOf, folders, errorOf, looked, detailOf, setUnfolded } = useFolderTree(
    project,
    places,
    files.data,
    shown,
  );
  const rows: FilesShown = { projectId, places, shared };
  const chosen = useChosenRow({
    projectId,
    places,
    all,
    shared,
    current,
    wantedFolder,
    setUnfolded,
    onLed: ({ place: { at } }) => {
      setFilter("");
      if (at?._tag === "Environment") {
        setHomes((before) => new Set([...before, at.environmentId]));
      }
    },
  });
  const { choose } = chosen;
  const onSelect = (treePaths: ReadonlyArray<string>) => {
    selection.choose(treePaths);
    const [first] = treePaths;
    if (first !== undefined && rowAt(places, first)?.isFolder === true) {
      choose(first);
    }
  };
  const onFold = (treePath: string, isFolded: boolean) => {
    const row = rowAt(places, treePath);
    if (row !== undefined) {
      const key = folderKey(row.place.key, row.path);
      setUnfolded((before) => (isFolded ? without(before, [key]) : new Set([...before, key])));
    }
  };
  /** Opens the file whose row an event is on; `false` where it is on none. */
  const openAt = (event: Event, press?: Press): boolean => {
    const row = selection.under(event);
    const address = row === undefined ? undefined : addressOf(shared, row);
    if (address === undefined) {
      return false;
    }
    chosen.forget();
    actions.open(address, press);
    return true;
  };

  const showHome = (id: EnvironmentId, isShown?: boolean) => {
    setHomes((before) => ((isShown ?? !before.has(id)) ? new Set([...before, id]) : without(before, [id])));
  };
  const folder = uploadFolder(shared, chosen.row);
  const { actions, add, isUploading, parts } = useFileActions(project, { uploadsTo: folder, showHome });
  const { dragged, props: drop } = useFileDrop(rows, add);
  const hasEnvironments = environmentIds.length > 0;
  const onCarry = (transfer: DataTransfer, treePaths: ReadonlyArray<string>) => {
    carry(transfer, carriedRows(rows, treePaths));
  };

  const failed = chosen.folder === undefined ? undefined : errorOf(chosen.folder);
  const asleepAt =
    chosen.row === undefined || stateOf(chosen.row.place) === undefined ? undefined : chosen.row.place.environmentId;
  const query = useSettledDown(filter.trim());
  const error = unknown ?? files.error;

  return (
    <div className="@container relative flex size-full flex-col bg-background text-sm" {...drop}>
      {error !== null && <p className="border-b px-3 py-1.5 text-xs text-error-foreground">{error.message}</p>}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <FilesHead
          filter={filter}
          onFilter={setFilter}
          onRefresh={() => {
            readAgain();
          }}
          onAddFolder={
            hasEnvironments
              ? () => {
                  actions.chooseFolder();
                }
              : undefined
          }
          folder={folder}
          isUploading={isUploading}
          onUpload={actions.upload}
        />
        {isKnown &&
          homeless.map((environment) => (
            <WithoutFolder
              key={environment.id}
              environment={environment}
              entries={[homeEntry(environment.id, homes, actions.toggleHome)]}
              onChoose={() => {
                actions.chooseFolder(environment.id);
              }}
            />
          ))}
        {!isKnown && error === null && <ListOutline className="pt-2" />}
        {isKnown && (
          <ContextMenu
            render={
              <div
                className="flex min-h-0 flex-1 flex-col"
                role="presentation"
                onContextMenuCapture={({ nativeEvent }) => {
                  selection.point(nativeEvent);
                }}
                // Files are opened from here: to the tree, a press with `Mod` would be one more row that is chosen.
                onClickCapture={(event) => {
                  // With `Shift` more rows are chosen, as for a message.
                  if (!event.shiftKey && openAt(event.nativeEvent)) {
                    event.stopPropagation();
                    event.preventDefault();
                  }
                }}
                // Pressed, the middle button would begin to scroll.
                onMouseDownCapture={(event) => {
                  if (event.button === 1) {
                    event.preventDefault();
                  }
                }}
                onAuxClickCapture={(event) => {
                  if (event.button === 1) {
                    openAt(event.nativeEvent, "behind");
                  }
                }}
              />
            }
            entries={() => {
              const target = selection.target();
              return target === undefined
                ? otherEntries(hasEnvironments, actions)
                : rowEntries(target.row, target.chosen, { shown: rows, homes, actions });
            }}
          >
            {filter.trim() === "" ? (
              <MarkedTree
                projectId={projectId}
                looked={looked}
                shown={shown}
                labels={labels}
                folders={folders}
                detailOf={detailOf}
                selected={chosen.treePath}
                dropAt={dragged?.to === undefined ? undefined : treePathOf(dragged.to)}
                kept={kept}
                onSelect={onSelect}
                onCarry={onCarry}
                onFold={onFold}
              />
            ) : (
              <Found
                of={rows}
                query={query}
                shown={shown}
                stateOf={stateOf}
                onChosen={selection.choose}
                onCarry={onCarry}
              />
            )}
          </ContextMenu>
        )}
        {asleepAt !== undefined && <AsleepNotice environmentId={asleepAt} className="shrink-0 border-t px-3 py-1.5" />}
        {failed !== undefined && failed !== null && chosen.row !== undefined && (
          <p className="flex shrink-0 items-center gap-2 border-t px-3 py-1.5 text-xs text-error-foreground">
            <span className="min-w-0 flex-1 wrap-anywhere">{failed.message}</span>
            <TrustOffer error={failed} />
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                readAgain(chosen.row?.place.at ?? undefined);
              }}
            >
              Try again
            </Button>
          </p>
        )}
        {dragged !== undefined && (
          <p className="shrink-0 border-t px-3 py-1.5 text-xs text-muted-foreground">
            {dragged.folder === undefined
              ? "You can only drop files into Shared files"
              : `Drop to upload to ${dragged.folder}`}
          </p>
        )}
      </div>
      {parts}
    </div>
  );
}
