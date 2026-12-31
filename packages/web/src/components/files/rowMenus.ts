import { homeAction, otherActions, rowActions } from "@loft/client/files/rowActions";
import type { FileAction, FileDoing } from "@loft/client/files/rowActions";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import {
  AtSignIcon,
  Columns2Icon,
  CopyIcon,
  DownloadIcon,
  FolderCheckIcon,
  FolderPlusIcon,
  HouseIcon,
  SquareTerminalIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react";

import type { OpenFile } from "#/dock/fileOpening.tsx";

const ICONS = {
  openBeside: Columns2Icon,
  download: DownloadIcon,
  copyPath: CopyIcon,
  mention: AtSignIcon,
  workHere: FolderCheckIcon,
  setMain: SquareTerminalIcon,
  addFolder: FolderPlusIcon,
  toggleHome: HouseIcon,
  takeAway: XIcon,
  upload: UploadIcon,
  remove: Trash2Icon,
} as const satisfies Record<FileAction["does"], unknown>;

const entryOf = ({ does, label, isDestructive = false, run }: FileAction): MenuEntry => ({
  label,
  icon: ICONS[does],
  destructive: isDestructive,
  onSelect: run,
});

export interface FileActions extends FileDoing<MenuEntry> {
  readonly open: OpenFile;
}

export const homeEntry = (...of: Parameters<typeof homeAction>): MenuEntry => entryOf(homeAction(...of));

export const rowEntries = (
  row: Parameters<typeof rowActions>[0],
  chosen: ReadonlyArray<string>,
  menus: Parameters<typeof rowActions<MenuEntry>>[2],
): ReadonlyArray<MenuEntry> => rowActions(row, chosen, menus, entryOf);

export const otherEntries = (hasEnvironments: boolean, actions: FileActions): ReadonlyArray<MenuEntry> =>
  otherActions(hasEnvironments, actions).map(entryOf);
