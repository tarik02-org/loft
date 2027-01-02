import type { Reason } from "@loft/utils/Reason";
import { useStart } from "@loft/plugin/client/start";
import { notDone } from "@loft/plugin/client/NotDone";
import { SHOWN_HERE, useChanging } from "@loft/plugin/client/change";
import * as Effect from "effect/Effect";
import { fileWords } from "@loft/client/equipment/fileWords";
import { canWake } from "@loft/client/equipment/machines";
import { canBeShown } from "@loft/client/files/shown";
import { attachmentUrl, fileAt, fileNow, troubleOf, useFilesNow, useKeepFile } from "@loft/client/queries/files";
import { openPlugin } from "@loft/client/plugins/plugins";
import type { FoundPlugin } from "@loft/domain/PluginBuild";
import { DialogPresence } from "@loft/ui/dialogs";
import { useMachines } from "@loft/client/queries/lists";
import { useAskSandbox, WAKE } from "#/components/environments/pastLimit.ts";
import { useUpdateMachine } from "@loft/client/queries/machines";
import { isImage } from "@loft/domain/Attachment";
import type { Attachment, AttachmentNow } from "@loft/domain/Attachment";
import { videoTypeOf } from "@loft/domain/mimeType";
import { renderMention } from "@loft/domain/Mention";
import type { MessageFolder } from "@loft/domain/Thread";
import { ContextMenu } from "@loft/ui/ContextMenu";
import { FileNamesContext } from "@loft/ui/FileName";
import { AttachedLabel, COPIED, mentionChip } from "@loft/ui/MentionChip";
import { Tip } from "@loft/ui/Tip";
import { Button } from "@loft/ui/button";
import { copyText } from "@loft/ui/copying";
import { OPENS } from "@loft/ui/opens";
import { Spinner } from "@loft/ui/spinner";
import { cn } from "@loft/ui/utils";
import {
  ArchiveIcon,
  CircleAlertIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileIcon,
  FileSymlinkIcon,
  FolderIcon,
  ImagesIcon,
  SunIcon,
} from "lucide-react";
import { useContext, useState } from "react";

import { OpenFileContext } from "#/dock/fileOpening.tsx";
import { useInFront } from "#/dock/panel.ts";
import { pressNow } from "#/dock/press.ts";
import { TakeAway } from "#/components/environments/TakeAway.tsx";
import { saysOf, useTickets } from "#/components/environments/useTickets.ts";
import { nameIn } from "@loft/client/files/nameIn";
import { AddPluginDialog } from "#/components/kit/laterDialogs.ts";
import { download } from "@loft/ui/download";
import { copyPicture } from "@loft/ui/pictures";
import { PART } from "@loft/ui/flight";

const CARD = "flex h-12 max-w-72 items-center gap-2.5 rounded-xl border bg-card px-3 text-sm";

/** The folders that a message is about. */
export function MeantFolders({ folders }: { readonly folders: ReadonlyArray<MessageFolder> }) {
  const tickets = useTickets();
  return (
    <ul aria-label="Folders" className="flex flex-wrap justify-end gap-2">
      {folders.map(({ environmentId, environment, path }) => {
        const held = tickets.of({ environmentId, path });
        return (
          <Tip key={`${environmentId} ${path}`} says={path}>
            <li className={CARD}>
              <FolderIcon className="size-4 shrink-0 text-icon-muted" />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{nameIn(path)}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {held === undefined ? `on ${environment}` : saysOf(held, environment)}
                </span>
              </span>
              {held?.isHere === true && <TakeAway name={nameIn(path)} path={held.ticket.path} />}
            </li>
          </Tip>
        );
      })}
    </ul>
  );
}

interface FileCardProps {
  readonly name: string;
  readonly says: string;
  /** Whether it is somewhere else. */
  readonly isLink: boolean;
}

function FileCard({ name, says, isLink }: FileCardProps) {
  const Icon = isLink ? FileSymlinkIcon : FileIcon;
  return (
    <>
      <Icon className="size-4 shrink-0 text-icon-muted" />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{name}</span>
        <span className="block truncate text-xs text-muted-foreground">{says}</span>
      </span>
    </>
  );
}

/** The end of the name of what `loft-plugin build` makes. */
const isPlugin = ({ name }: Attachment) => name.endsWith(".loft");

/** Has the person look at a plugin that an agent shows, before it is added. Nobody else can add it. */
function AddPlugin({ url }: { readonly url: string }) {
  const [found, setFound] = useState<FoundPlugin>();
  const look = useChanging(
    () =>
      Effect.flatMap(troubleOf(url), (said): Effect.Effect<FoundPlugin, Reason> =>
        said === undefined ? Effect.flatMap(fileAt(url), openPlugin) : notDone(said),
      ),
    { onSuccess: setFound },
  );
  return (
    <>
      <Button
        size="xs"
        variant="outline"
        disabled={look.isPending}
        onClick={() => {
          look.mutate(undefined, { failed: SHOWN_HERE });
        }}
      >
        Add to Loft…
      </Button>
      {look.error !== null && (
        <Tip says={look.error.message}>
          <CircleAlertIcon aria-label={look.error.message} className="size-4 shrink-0 text-destructive" />
        </Tip>
      )}
      <DialogPresence>
        {found === undefined ? undefined : (
          <AddPluginDialog
            found={found}
            onClose={() => {
              setFound(undefined);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}

/** Where a project has it in its own files, if it does. */
const pathNow = ({ id }: Attachment, now: AttachmentNow | undefined): Effect.Effect<string | undefined> =>
  typeof now?.path === "string"
    ? Effect.succeed(now.path)
    : fileNow(id).pipe(
        Effect.map((known) => known?.path ?? undefined),
        Effect.orElseSucceed(() => undefined),
      );

interface FileItemProps {
  readonly file: Attachment;
  /** What there is of it now, once that is known. */
  readonly now: AttachmentNow | undefined;
}

/** Shows a file of the conversation, or saves it, and says why if neither can be. */
function useFileOpening({ file, now }: FileItemProps) {
  const names = useContext(FileNamesContext);
  const openFile = useContext(OpenFileContext);
  const start = useStart();
  const [trouble, setTrouble] = useState<string>();
  const { state = "Here", link = null } = now ?? {};
  const isOpenable = state === "Here" || state === "Changed";
  const isShown = canBeShown({ name: file.name, size: now?.size ?? file.size });
  const url = attachmentUrl(file.id);

  const look = (then: () => void) =>
    Effect.map(troubleOf(url), (said) => {
      setTrouble(said);
      if (said === undefined) {
        then();
      }
    });
  const save = look(() => {
    download(url, file.name);
  });
  /** In a tab, or to the person's own disk if none can show it, or the project does not have its folder. */
  const open = () => {
    // It may take longer to find than a press is remembered.
    const press = pressNow();
    if (isShown && link !== null && names !== undefined) {
      const there = { name: link.path, at: link.environment };
      names.open(there);
      start(
        Effect.flatMap(
          Effect.promise(() => names.has(there)),
          (isThere) => (isThere ? Effect.void : save),
        ),
      );
    } else if (isShown && link === null) {
      start(
        Effect.flatMap(pathNow(file, now), (path) => {
          if (path === undefined) {
            return save;
          }
          openFile({ place: null, path }, press);
          return Effect.void;
        }),
      );
    } else {
      start(save);
    }
  };
  return { state, link, url, isOpenable, isShown, isPicture: isImage(file) && isOpenable, trouble, look, save, open };
}

/** A file where the text of its message speaks of it. */
export function FileInText({ file, now }: FileItemProps) {
  const { url, isOpenable, isShown, isPicture, trouble, open } = useFileOpening({ file, now });
  const problem = trouble ?? (isOpenable ? undefined : fileWords(file, now, undefined));
  return (
    <button
      type="button"
      {...(isShown ? OPENS : {})}
      disabled={!isOpenable}
      className={mentionChip("cursor-pointer select-text enabled:hover:bg-foreground/[0.14] disabled:cursor-default")}
      {...{ [COPIED]: renderMention({ kind: "attachment", id: file.id, label: file.name }) }}
      onClick={open}
    >
      <AttachedLabel kind="attachment" look={{ name: file.name, preview: isPicture ? url : undefined, problem }} />
    </button>
  );
}

const NOT_WOKEN = "Couldn't wake the sandbox";

function FileItem({ file, now }: FileItemProps) {
  const inFront = useInFront();
  const machines = useMachines();
  const start = useStart();
  const keep = useKeepFile();
  const wake = useUpdateMachine();
  const askSandbox = useAskSandbox();
  const { state, link, url, isOpenable, isShown, isPicture, trouble, look, save, open } = useFileOpening({ file, now });
  const machine = machines.find(({ environmentId }) => environmentId === link?.environmentId);
  const isWakeable = state === "Asleep" && machine !== undefined && canWake(machine);
  const wakeIt = () => {
    if (machine !== undefined) {
      const { environmentId } = machine;
      start(askSandbox(wake.run, { environmentId, wanted: "hot" }, { failed: NOT_WOKEN, again: WAKE }));
    }
  };
  const held = useTickets().of({ environmentId: link?.environmentId ?? null, path: link?.path ?? "" });
  const canTake = held?.isHere === true;
  const says = keep.isPending
    ? "Copying"
    : held !== undefined && link !== null && isOpenable
      ? saysOf(held, link.environment)
      : fileWords(file, now, machine);
  const said = trouble ?? keep.error?.message;
  return (
    <ContextMenu
      render={<li {...{ [PART]: file.id }} className="min-w-0" />}
      entries={() => [
        isOpenable &&
          isShown && {
            label: "Open",
            icon: ExternalLinkIcon,
            onSelect: () => {
              open();
            },
          },
        isPicture && {
          label: "Copy image",
          icon: ImagesIcon,
          onSelect: () => {
            copyPicture(url);
          },
        },
        isOpenable && {
          label: "Download",
          icon: DownloadIcon,
          onSelect: () => {
            start(save);
          },
        },
        isOpenable &&
          link !== null && {
            label: "Keep a copy",
            icon: ArchiveIcon,
            disabled: keep.isPending,
            onSelect: () => {
              keep.mutate(file.id, { failed: SHOWN_HERE });
            },
          },
        isWakeable && { label: "Wake up", icon: SunIcon, onSelect: wakeIt },
        {
          label: "Copy name",
          icon: CopyIcon,
          onSelect: () => {
            copyText(file.name);
          },
        },
        link !== null && {
          label: "Copy path",
          icon: CopyIcon,
          onSelect: () => {
            copyText(link.path);
          },
        },
      ]}
    >
      {isPicture && trouble === undefined ? (
        <Tip says={file.name}>
          <button
            type="button"
            {...OPENS}
            className="block max-w-full cursor-pointer rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => {
              open();
            }}
          >
            <img
              src={url}
              alt={file.name}
              onError={() => {
                start(look(() => undefined));
              }}
              className="max-h-64 min-h-12 max-w-full rounded-xl border border-border/70 bg-muted/40 object-contain"
            />
          </button>
        </Tip>
      ) : isOpenable && videoTypeOf(file) !== undefined && trouble === undefined ? (
        <div className="w-112 max-w-full overflow-hidden rounded-xl border bg-card">
          {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- attachments have no separate caption file */}
          <video
            ref={inFront ? undefined : (video) => video?.pause()}
            aria-label={file.name}
            src={url}
            controls
            playsInline
            preload="metadata"
            className="aspect-video w-full bg-black object-contain"
            onError={() => {
              start(look(() => undefined));
            }}
          />
          <div className="flex items-center gap-2.5 py-1 ps-3 pe-1 text-sm">
            <FileCard name={file.name} says={says} isLink={link !== null} />
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={`Download ${file.name}`}
              title="Download"
              className="pointer-coarse:size-11"
              onClick={() => {
                start(save);
              }}
            >
              <DownloadIcon />
            </Button>
            {canTake && <TakeAway name={file.name} path={held.ticket.path} />}
          </div>
        </div>
      ) : isOpenable && isPlugin(file) ? (
        <div className={cn(CARD, "max-w-96")}>
          <FileCard name={file.name} says={says} isLink={link !== null} />
          <AddPlugin url={url} />
        </div>
      ) : isOpenable ? (
        <div className={cn("group/file relative", canTake ? "max-w-80" : "max-w-72")}>
          <button
            type="button"
            {...(isShown ? OPENS : {})}
            className={cn(
              CARD,
              "w-full cursor-pointer text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
              (isShown || canTake) && "pe-10 pointer-coarse:pe-12",
              canTake && "max-w-80",
              isShown && canTake && "pe-17 pointer-coarse:pe-23",
            )}
            onClick={() => {
              open();
            }}
          >
            <FileCard name={file.name} says={says} isLink={link !== null} />
            {!isShown && <DownloadIcon className="size-3.5 shrink-0 text-muted-foreground" />}
          </button>
          {(isShown || canTake) && (
            <span className="absolute inset-y-0 end-2 flex items-center gap-1 pointer-coarse:end-0.5">
              {!isShown ? undefined : keep.isPending ? (
                <Spinner size="xs" tone="muted" />
              ) : (
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={`Download ${file.name}`}
                  title="Download"
                  className="opacity-0 group-hover/file:opacity-100 focus-visible:opacity-100 pointer-coarse:size-11 pointer-coarse:opacity-100"
                  onClick={() => {
                    start(save);
                  }}
                >
                  <DownloadIcon />
                </Button>
              )}
              {canTake && <TakeAway name={file.name} path={held.ticket.path} />}
            </span>
          )}
        </div>
      ) : (
        <div className={cn(CARD, "text-muted-foreground")}>
          <FileCard name={file.name} says={says} isLink={link !== null} />
          {isWakeable && (
            <Button size="xs" variant="outline" disabled={wake.isPending} onClick={wakeIt}>
              Wake up
            </Button>
          )}
        </div>
      )}
      {said !== undefined && <p className="mt-1 max-w-72 text-xs wrap-anywhere text-error-foreground">{said}</p>}
    </ContextMenu>
  );
}

/** Files in the conversation: images and videos as they are, and others to open, or to download if no tab can show them. */
export function Files({ files, end = false }: { readonly files: ReadonlyArray<Attachment>; readonly end?: boolean }) {
  const now = useFilesNow(files);
  return (
    <ul className={cn("flex min-w-0 flex-wrap gap-2", end && "justify-end")}>
      {files.map((file) => (
        <FileItem key={file.id} file={file} now={now.get(file.id)} />
      ))}
    </ul>
  );
}
