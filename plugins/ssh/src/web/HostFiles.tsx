import type { FileEntry } from "@loft/domain/FilePlace";
import { useStart } from "@loft/plugin/client/start";
import type { TabAddress } from "@loft/plugin/client/Tab";
import { useView, useViewRef, useViewSet } from "@loft/plugin/client/view";
import { useUpload } from "@loft/plugin/web/upload";
import { Anchor } from "@loft/ui/anchor";
import { Button } from "@loft/ui/button";
import { ContextMenu } from "@loft/ui/ContextMenu";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { copyText } from "@loft/ui/copying";
import { ConfirmDialog, DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { download } from "@loft/ui/download";
import { Field, text } from "@loft/ui/fields";
import { FilesHead } from "@loft/ui/FilesHead";
import { ListOutline } from "@loft/ui/Outline";
import { PlacesTree } from "@loft/ui/PlacesTree";
import type { Detail, FolderState } from "@loft/domain/fileTree";
import { rowUnder } from "@loft/ui/rowUnder";
import * as FileSize from "@loft/utils/FileSize";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  CopyIcon,
  DownloadIcon,
  FolderPlusIcon,
  PencilIcon,
  SquareTerminalIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { DragEvent } from "react";

import type { HostId } from "../Host.ts";
import {
  fileUrl,
  useFolders,
  useHome,
  useMakeFolder,
  useReadAgain,
  useRemoveFile,
  useRename,
} from "../client/files.ts";
import {
  besides,
  filtered,
  folderOfRow,
  HOME,
  isFolderRow,
  isTop,
  joined,
  LABELS,
  pathOfRow,
  rowAbove,
} from "../client/paths.ts";
import { FILE_TAB, TERMINAL_TAB } from "../client/tabs.ts";
import { NotThere } from "./Instead.tsx";
import { uploads, useArrived, useUploads } from "./uploads.ts";

const UNFOLDED: ReadonlySet<string> = new Set([`${HOME}/`]);
const NO_MARKS: ReadonlyArray<never> = [];
/** What a name of a file cannot have. */
const NAME = { pattern: "[^\\/]+", title: "A name, without slashes" };

/** What somebody is asked before it is done. */
type Asking =
  | { readonly _tag: "Rename" | "Delete"; readonly path: string; readonly isFolder: boolean }
  | { readonly _tag: "NewFolder"; readonly folder: string }
  | {
      readonly _tag: "Replace";
      readonly folder: string;
      readonly files: ReadonlyArray<File>;
      readonly names: ReadonlyArray<string>;
    };

interface HostFilesProps {
  readonly hostId: HostId;
  readonly shown: boolean;
  readonly onOpen: (address: TabAddress) => void;
}

/** The files of a host, as the app shows those of a project. */
export function HostFiles({ hostId, shown, onOpen }: HostFilesProps) {
  const { data: home, error, isFetching, refetch } = useHome(hostId, shown);
  return (
    <div className="flex size-full flex-col bg-background text-sm">
      {home !== undefined ? (
        <Files hostId={hostId} home={home} shown={shown} onOpen={onOpen} />
      ) : error !== null ? (
        <NotThere hostId={hostId} error={error} isBusy={isFetching} onAgain={() => void refetch()} />
      ) : (
        <>
          {/* Over the files is the field that filters them: `FilesHead`. */}
          <div className="h-9 shrink-0 border-b max-md:h-12" />
          <ListOutline className="pt-2" />
        </>
      )}
    </div>
  );
}

function Files({ hostId, home, shown, onOpen }: HostFilesProps & { readonly home: string }) {
  const [filter, setFilter] = useView("filter", Schema.String, "");
  const { names: unfolded, set: setUnfolded } = useViewSet("unfolded", UNFOLDED);
  const [selected, setSelected] = useView("selected", Schema.String, "");
  const kept = useViewRef("scroll", Anchor);
  const upload = useUpload();
  const start = useStart();
  const open = useMemo(() => [...unfolded].toSorted(), [unfolded]);
  const paths = useMemo(() => open.map((row) => pathOfRow(row, home)), [open, home]);
  const answers = useFolders(hostId, paths, shown);
  const readAgain = useReadAgain(hostId);
  const going = useUploads(hostId);
  const arrived = useArrived();
  const readNews = useEffectEvent(readAgain);
  useEffect(() => {
    if (arrived > 0) {
      readNews();
    }
  }, [arrived]);
  const folders = useMemo((): ReadonlyMap<string, FolderState> => {
    const all = new Set(open);
    return new Map(
      open.flatMap((row, index) => {
        const answer = answers[index];
        return answer === undefined
          ? []
          : [[row, { ...answer, folder: answer.folder && filtered(answer.folder, row, filter, all) }] as const];
      }),
    );
  }, [open, answers, filter]);
  const entryOf = useMemo(
    () =>
      (row: string): FileEntry | undefined => {
        const above = rowAbove(row);
        const name = row.slice(above.length).replace(/\/$/, "");
        return folders.get(above)?.folder?.entries.find((entry) => entry.name === name);
      },
    [folders],
  );
  const detailOf = useMemo(
    () =>
      (row: string): Detail | undefined => {
        if (row === `${HOME}/`) {
          return { text: home };
        }
        const entry = isFolderRow(row) ? undefined : entryOf(row);
        return entry && { text: FileSize.say(entry.size) };
      },
    [entryOf, home],
  );

  const [asking, setAsking] = useState<Asking>();
  const [dropAt, setDropAt] = useState<string>();
  const pointed = useRef<string>(undefined);
  const picker = useRef<HTMLInputElement>(null);
  /** Where chosen files go. The menu may be of another folder than the one that is chosen. */
  const uploadsTo = useRef<string>(undefined);
  const chosenFolder = pathOfRow(folderOfRow(selected), home);

  const send = (folder: string, files: ReadonlyArray<File>, replaces: boolean) => {
    for (const file of files) {
      uploads.send(start, upload, { hostId, path: joined(folder, file.name), file, replaces });
    }
  };
  const add = (folder: string, files: ReadonlyArray<File>) => {
    const there = answers[paths.indexOf(folder)]?.folder?.entries ?? [];
    const names = files.map(({ name }) => name).filter((name) => there.some((entry) => entry.name === name));
    if (names.length === 0) {
      send(folder, files, false);
    } else {
      setAsking({ _tag: "Replace", folder, files, names });
    }
  };
  const pick = (folder: string) => {
    uploadsTo.current = folder;
    picker.current?.click();
  };

  /** Of the row that somebody has pointed at, which need not be the one that is chosen. */
  const entriesOf = (row: string): ReadonlyArray<MenuEntry> => {
    const path = pathOfRow(row === "" ? `${HOME}/` : row, home);
    const folder = pathOfRow(folderOfRow(row), home);
    const isFile = row !== "" && !isFolderRow(row);
    const isLasting = row === "" || isTop(row);
    return [
      isFile && {
        label: "Download",
        icon: DownloadIcon,
        onSelect: () => {
          download(fileUrl(hostId, path), PosixPath.name(path));
        },
      },
      {
        label: "Upload here…",
        icon: UploadIcon,
        onSelect: () => {
          pick(folder);
        },
      },
      {
        label: "New folder…",
        icon: FolderPlusIcon,
        onSelect: () => {
          setAsking({ _tag: "NewFolder", folder });
        },
      },
      {
        label: "Open a terminal here",
        icon: SquareTerminalIcon,
        onSelect: () => {
          onOpen(TERMINAL_TAB.at({ hostId, shell: crypto.randomUUID(), folder }));
        },
      },
      {
        label: "Copy path",
        icon: CopyIcon,
        onSelect: () => {
          copyText(path);
        },
      },
      !isLasting && "separator",
      !isLasting && {
        label: "Rename…",
        icon: PencilIcon,
        onSelect: () => {
          setAsking({ _tag: "Rename", path, isFolder: !isFile });
        },
      },
      !isLasting && {
        label: "Delete…",
        icon: Trash2Icon,
        destructive: true,
        onSelect: () => {
          setAsking({ _tag: "Delete", path, isFolder: !isFile });
        },
      },
    ];
  };
  const drop = {
    onDragOver: (event: DragEvent) => {
      if (event.dataTransfer.types.includes("Files")) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setDropAt(folderOfRow(rowUnder(event.nativeEvent) ?? ""));
      }
    },
    onDragLeave: (event: DragEvent) => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
        setDropAt(undefined);
      }
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      setDropAt(undefined);
      add(pathOfRow(folderOfRow(rowUnder(event.nativeEvent) ?? ""), home), [...event.dataTransfer.files]);
    },
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col" {...drop}>
      <FilesHead
        filter={filter}
        onFilter={setFilter}
        onRefresh={readAgain}
        onAddFolder={undefined}
        folder={chosenFolder}
        isUploading={false}
        onUpload={() => {
          pick(chosenFolder);
        }}
      />
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={({ currentTarget }) => {
          add(uploadsTo.current ?? chosenFolder, [...(currentTarget.files ?? [])]);
          currentTarget.value = "";
        }}
      />
      <ContextMenu
        render={
          <div
            className="flex min-h-0 flex-1 flex-col"
            role="presentation"
            onContextMenuCapture={({ nativeEvent }) => {
              pointed.current = rowUnder(nativeEvent);
            }}
          />
        }
        entries={() => entriesOf(pointed.current ?? "")}
      >
        <PlacesTree
          labels={LABELS}
          folders={folders}
          marks={NO_MARKS}
          detailOf={detailOf}
          selected={selected === "" ? undefined : selected}
          dropAt={dropAt}
          kept={kept}
          onSelect={([row]) => {
            if (row !== undefined && row !== selected) {
              setSelected(row);
              if (!isFolderRow(row)) {
                onOpen(FILE_TAB.at({ hostId, path: pathOfRow(row, home) }));
              }
            }
          }}
          onCarry={() => undefined}
          onFold={(row, isFolded) => {
            setUnfolded((before) =>
              isFolded ? new Set([...before].filter((one) => one !== row)) : new Set([...before, row]),
            );
          }}
        />
      </ContextMenu>
      {dropAt !== undefined && (
        <p className="shrink-0 truncate border-t px-3 py-1.5 text-xs text-muted-foreground">
          Drop to put it in {pathOfRow(dropAt, home)}
        </p>
      )}
      {going.map(({ key, name, path, sent, stop }) => (
        <div
          key={key}
          role="status"
          className="relative flex h-9 shrink-0 items-center gap-2 border-t ps-3 pe-1.5 text-xs"
        >
          <span
            aria-hidden
            className="absolute inset-x-0 top-0 h-0.5 origin-left bg-primary"
            style={{ transform: `scaleX(${sent})` }}
          />
          <span className="min-w-0 flex-1 truncate">{path}</span>
          <span className="text-muted-foreground tabular-nums">{Math.floor(sent * 100)} %</span>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={`Stop uploading ${name}`}
            title="Stop"
            onClick={stop}
          >
            <XIcon />
          </Button>
        </div>
      ))}
      <DialogPresence>
        {asking === undefined ? undefined : (
          <Asked
            hostId={hostId}
            asking={asking}
            onReplace={(folder, files) => {
              send(folder, files, true);
            }}
            onClose={() => {
              setAsking(undefined);
            }}
          />
        )}
      </DialogPresence>
    </div>
  );
}

interface AskedProps {
  readonly hostId: HostId;
  readonly asking: Asking;
  readonly onReplace: (folder: string, files: ReadonlyArray<File>) => void;
  readonly onClose: () => void;
}

function Asked({ hostId, asking, onReplace, onClose }: AskedProps) {
  const rename = useRename(hostId);
  const remove = useRemoveFile(hostId);
  const makeFolder = useMakeFolder(hostId);
  switch (asking._tag) {
    case "Rename":
      return (
        <FormDialog
          title={`Rename ${PosixPath.name(asking.path)}`}
          action="Rename"
          onClose={onClose}
          onSubmit={(form) => rename.run({ path: asking.path, to: besides(asking.path, text(form, "name")) })}
        >
          <Field label="Name" name="name" required {...NAME} defaultValue={PosixPath.name(asking.path)} />
        </FormDialog>
      );
    case "NewFolder":
      return (
        <FormDialog
          title={`New folder in ${asking.folder}`}
          action="Make"
          onClose={onClose}
          onSubmit={(form) => makeFolder.run(joined(asking.folder, text(form, "name")))}
        >
          <Field label="Name" name="name" required {...NAME} />
        </FormDialog>
      );
    case "Delete":
      return (
        <ConfirmDialog
          title={`Delete ${PosixPath.name(asking.path)}?`}
          description={
            asking.isFolder
              ? `${asking.path} and everything in it will be deleted from the host. This can't be undone.`
              : `${asking.path} will be deleted from the host. This can't be undone.`
          }
          action="Delete"
          onConfirm={() => remove.run(asking.path)}
          onClose={onClose}
        />
      );
    case "Replace":
      return (
        <ConfirmDialog
          title={`Replace ${asking.names.join(", ")}?`}
          description={`The current version in ${asking.folder} will be lost.`}
          action="Replace"
          onConfirm={() =>
            Effect.sync(() => {
              onReplace(asking.folder, asking.files);
            })
          }
          onClose={onClose}
        />
      );
  }
}
