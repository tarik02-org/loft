import type { EnvironmentId } from "@loft/domain/Environment";
import type { FileAddress } from "@loft/domain/FilePlace";
import type { Mention } from "@loft/domain/Mention";
import type { AddFolder, FolderId } from "@loft/domain/ProjectFolder";

import { canWorkIn } from "#/files/filePlaces.ts";
import type { Row } from "#/files/filePlaces.ts";
import { addressOf, canBeMain, fullPath, isRoot, mentionedWith, removable, takenAwayWith } from "#/files/fileRows.ts";
import type { FilesShown } from "#/files/fileRows.ts";

/** One of the things that can be done with a file or a folder. */
export interface FileAction {
  readonly does:
    | "openBeside"
    | "download"
    | "copyPath"
    | "mention"
    | "workHere"
    | "setMain"
    | "addFolder"
    | "toggleHome"
    | "takeAway"
    | "upload"
    | "remove";
  readonly label: string;
  readonly isDestructive?: boolean;
  readonly run: () => void;
}

export interface Removing {
  /** The full one on the server. */
  readonly path: string;
  readonly isFolder: boolean;
}

/** What does them, and what plugins add, which is an `Entry` of a menu already. */
export interface FileDoing<Entry> {
  readonly openBeside: (file: FileAddress) => void;
  readonly download: (file: FileAddress) => void;
  readonly copy: (path: string) => void;
  readonly mention: (mention: Mention) => void;
  /** What plugins do with a file. */
  readonly entriesOf: (file: FileAddress) => ReadonlyArray<Entry>;
  /** What they do with a folder or a file of an environment, by its full path. */
  readonly placeEntries: (id: EnvironmentId, path: string, isFile: boolean) => ReadonlyArray<Entry>;
  readonly upload: () => void;
  readonly remove: (removing: Removing) => void;
  /** Asks for a folder to work in, of one environment or of any. */
  readonly chooseFolder: (environmentId?: EnvironmentId) => void;
  readonly workIn: (folder: AddFolder) => void;
  readonly takeAway: (folders: ReadonlyArray<FolderId>) => void;
  readonly setMain: (folder: FolderId) => void;
  /** Shows the home folder of an environment, or does not any more. */
  readonly toggleHome: (environmentId: EnvironmentId) => void;
}

interface Menus<Entry> {
  readonly shown: FilesShown;
  /** The environments whose home folder is shown. */
  readonly homes: ReadonlySet<string>;
  readonly actions: FileDoing<Entry>;
}

/** What is `false` is not there. */
type Actions = ReadonlyArray<FileAction | false>;

export const homeAction = (
  environmentId: EnvironmentId,
  homes: ReadonlySet<string>,
  onToggle: FileDoing<never>["toggleHome"],
): FileAction => ({
  does: "toggleHome",
  label: homes.has(environmentId) ? "Hide the home folder" : "Show the home folder",
  run: () => {
    onToggle(environmentId);
  },
});

/** What can be done with a folder as one that the project works in. */
function folderActions<Entry>(row: Row, chosen: ReadonlyArray<string>, menus: Menus<Entry>): Actions {
  const { shown, actions } = menus;
  const { place, path } = row;
  const { environmentId, own } = place;
  if (environmentId === undefined) {
    return [];
  }
  if (path !== "") {
    return [
      canWorkIn(row) && {
        does: "workHere",
        label: "Work here",
        run: () => {
          actions.workIn({ environmentId, path: fullPath(shown.shared, row) ?? path });
        },
      },
    ];
  }
  const away = takenAwayWith(shown.places, chosen, row);
  return [
    own !== undefined &&
      canBeMain(shown.places, place) && {
        does: "setMain",
        label: "Make default folder",
        run: () => {
          actions.setMain(own.id);
        },
      },
    {
      does: "addFolder",
      label: "Add a folder…",
      run: () => {
        actions.chooseFolder(environmentId);
      },
    },
    homeAction(environmentId, menus.homes, actions.toggleHome),
    away.length > 0 && {
      does: "takeAway",
      label: away.length === 1 ? "Remove from project" : `Remove ${away.length} from project`,
      run: () => {
        actions.takeAway(away);
      },
    },
  ];
}

/** What can be done with a row, and with all that are chosen if it is among them. */
export function rowActions<Entry>(
  row: Row,
  chosen: ReadonlyArray<string>,
  menus: Menus<Entry>,
  entryOf: (action: FileAction) => Entry,
): ReadonlyArray<Entry | "separator"> {
  const { shown, actions } = menus;
  const { path, isFolder } = row;
  const inEnvironment = row.place.environmentId;
  const whole = fullPath(shown.shared, row);
  const address = addressOf(shown.shared, row);
  const removed = removable(shown.shared, row);
  const mentioned = mentionedWith(shown, chosen, row);
  const entries = (all: Actions) => all.filter((action) => action !== false).map(entryOf);
  return [
    ...entries([
      address !== undefined && {
        does: "openBeside",
        label: "Open to the side",
        run: () => {
          actions.openBeside(address);
        },
      },
    ]),
    ...(address === undefined ? [] : actions.entriesOf(address)),
    ...(inEnvironment === undefined || whole === undefined
      ? []
      : actions.placeEntries(inEnvironment, whole, !isFolder)),
    ...entries([
      address !== undefined && {
        does: "download",
        label: "Download",
        run: () => {
          actions.download(address);
        },
      },
      {
        does: "copyPath",
        label: "Copy path",
        run: () => {
          actions.copy(whole ?? path);
        },
      },
      mentioned.length > 0 && {
        does: "mention",
        label: mentioned.length === 1 ? "Mention in message" : `Mention ${mentioned.length} in message`,
        run: () => {
          for (const { mention } of mentioned) {
            actions.mention(mention);
          }
        },
      },
    ]),
    "separator",
    ...entries([
      ...folderActions(row, chosen, menus),
      removed !== undefined && {
        does: "remove",
        label: isRoot(removed) ? "Empty…" : "Delete…",
        isDestructive: true,
        run: () => {
          actions.remove({ path: removed, isFolder });
        },
      },
    ]),
  ];
}

/** What can be done beside all rows. */
export const otherActions = (
  hasEnvironments: boolean,
  { upload, chooseFolder }: Pick<FileDoing<never>, "upload" | "chooseFolder">,
): ReadonlyArray<FileAction> => [
  { does: "upload", label: "Upload…", run: upload },
  ...(hasEnvironments
    ? [
        {
          does: "addFolder",
          label: "Add a folder…",
          run: () => {
            chooseFolder();
          },
        } as const,
      ]
    : []),
];
