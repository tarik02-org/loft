import { AttachmentId, isImage } from "@loft/domain/Attachment";
import { showHidden } from "@loft/domain/hiddenText";
import type { MessageFolder } from "@loft/domain/Thread";
import { Button } from "@loft/ui/button";
import { Spinner } from "@loft/ui/spinner";
import { Tip } from "@loft/ui/Tip";
import { cn } from "@loft/ui/utils";
import { FileIcon, FileSymlinkIcon, FolderIcon, RotateCwIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { CaptureTile } from "@loft/ui/CaptureTile";
import type { AttachedLook } from "@loft/ui/MentionChip";
import { PreviewPicture } from "#/components/editor/PreviewPicture.tsx";
import { useTickets } from "#/components/environments/useTickets.ts";
import { SecretTile } from "#/components/composer/MessageSecrets.tsx";
import { RemoveTile } from "@loft/ui/RemoveTile";
import type { DraftCapture, DraftSecret } from "@loft/client/message/drafts";
import { nameIn } from "@loft/client/files/nameIn";
import { PART } from "@loft/ui/flight";
import { pictureNamed } from "@loft/ui/pictures";
import { attachmentUrl, useFilesNow } from "@loft/client/queries/files";
import type { Upload } from "@loft/client/message/uploads";

const NO_FOLDERS: ReadonlyArray<MessageFolder> = [];

interface AttachedProps {
  readonly captures: ReadonlyArray<DraftCapture>;
  readonly secrets: ReadonlyArray<DraftSecret>;
  /** Those of captures too. */
  readonly uploads: ReadonlyArray<Upload>;
  readonly folders?: ReadonlyArray<MessageFolder>;
  readonly onRemoveCapture: (id: string) => void;
  readonly onRemoveSecret: (secret: DraftSecret) => void;
  readonly onRemoveUpload: (upload: Upload) => void;
  readonly onRemoveFolder?: (folder: MessageFolder) => void;
}

/** What goes with a message that is being written, above its text. */
export const Attached = ({
  captures,
  secrets,
  uploads,
  folders = NO_FOLDERS,
  onRemoveCapture,
  onRemoveSecret,
  onRemoveUpload,
  onRemoveFolder,
}: AttachedProps) =>
  (uploads.length > 0 || folders.length > 0 || captures.length > 0 || secrets.length > 0) && (
    <ul aria-label="Attached" className="mb-3 flex flex-wrap gap-2">
      {captures.map((capture) => (
        <li key={capture.id} {...{ [PART]: capture.id }}>
          <CaptureTile
            capture={capture}
            files={uploads
              .filter(({ of }) => of === capture.id)
              .map(({ id, name, preview, state }) => ({ id, name, state, preview: pictureOf({ preview, state }) }))}
            onRemove={() => {
              onRemoveCapture(capture.id);
            }}
          />
        </li>
      ))}
      {secrets.map((secret) => (
        <SecretTile
          key={secret.key}
          secret={secret}
          onRemove={() => {
            onRemoveSecret(secret);
          }}
        />
      ))}
      {uploads
        .filter(({ of }) => of === null)
        .map((upload) => (
          <UploadTile
            key={upload.id}
            upload={upload}
            onRemove={() => {
              onRemoveUpload(upload);
            }}
          />
        ))}
      {folders.map((folder) => (
        <FolderTile
          key={`${folder.environmentId} ${folder.path}`}
          folder={folder}
          onRemove={() => {
            onRemoveFolder?.(folder);
          }}
        />
      ))}
    </ul>
  );

/** What something is called, and what is to be said of it. */
const Named = ({
  icon: Icon,
  name,
  says,
}: {
  /** None where something else stands in its place. */
  readonly icon: LucideIcon | undefined;
  readonly name: string;
  readonly says: string | undefined;
}) => (
  <div className="flex size-full items-center gap-2 px-2.5 pe-7 text-xs">
    {Icon !== undefined && <Icon className="size-4 shrink-0 text-icon-muted" />}
    <span className="min-w-0">
      <span className={cn("break-words", says === undefined ? "line-clamp-3" : "line-clamp-2")}>{name}</span>
      {says !== undefined && <span className="block truncate text-muted-foreground tabular-nums">{says}</span>}
    </span>
  </div>
);

function FolderTile({
  folder: { environmentId, path, environment },
  onRemove,
}: {
  readonly folder: MessageFolder;
  readonly onRemove: () => void;
}) {
  const name = nameIn(path);
  const { of, forget } = useTickets();
  const isTicket = of({ environmentId, path }) !== undefined;
  return (
    <Tip says={path}>
      <li className="relative h-16 w-40 overflow-hidden rounded-lg border border-border/80 bg-background">
        <Named icon={FolderIcon} name={name} says={isTicket ? "Read only" : `on ${environment}`} />
        <RemoveTile
          name={name}
          onRemove={() => {
            onRemove();
            forget({ environmentId, path });
          }}
        />
      </li>
    </Tip>
  );
}

const lookOf = (name: string, files: ReadonlyArray<Upload>): AttachedLook => {
  const failed = files.map(({ state }) => state).find((state) => state._tag === "Failed");
  return {
    name,
    preview: files.map(pictureOf).find((one) => one !== undefined),
    isComing: files.some(({ state }) => state._tag === "Uploading"),
    problem: failed?.reason,
  };
};
/** The same where the text speaks of it, by what that calls it. */
export function attachedLooks(
  uploads: ReadonlyArray<Upload>,
  captures: ReadonlyArray<DraftCapture>,
): ReadonlyMap<string, AttachedLook> {
  return new Map([
    ...uploads.flatMap((upload) => {
      const look = lookOf(upload.name, [upload]);
      const { id, of, state } = upload;
      const names = state._tag === "Done" ? [id, state.attachment.id] : [id];
      return of === null ? names.map((name) => [name, look] as const) : [];
    }),
    ...captures.map(
      ({ id, title }) =>
        [
          id,
          lookOf(
            showHidden(title),
            uploads.filter(({ of }) => of === id),
          ),
        ] as const,
    ),
  ]);
}

const NO_FILE = AttachmentId.make("");

/** The picture that it is, if it is one. */
const pictureOf = ({ preview, state }: Pick<Upload, "preview" | "state">) =>
  preview ?? (state._tag === "Done" && isImage(state.attachment) ? attachmentUrl(state.attachment.id) : undefined);

function UploadTile({ upload, onRemove }: { readonly upload: Upload; readonly onRemove: () => void }) {
  const { name, state } = upload;
  const preview = pictureOf(upload);
  const attachment = state._tag === "Done" ? state.attachment : undefined;
  /** Where it stayed, if it was not sent. */
  const link = useFilesNow(attachment === undefined || preview !== undefined ? [] : [attachment]).get(
    attachment?.id ?? NO_FILE,
  )?.link;
  const at = link?.environment;
  const { of } = useTickets();
  const isTicket = link !== undefined && link !== null && of(link) !== undefined;
  const failed = state._tag === "Failed";
  const again = failed ? state.again : undefined;
  const percent = state._tag === "Uploading" ? state.percent : undefined;
  return (
    <Tip says={failed ? `${name}: ${state.reason}` : (link?.path ?? name)}>
      <li
        {...{ [PART]: attachment?.id }}
        className={cn(
          "relative h-16 overflow-hidden rounded-lg border bg-background",
          failed ? "border-destructive" : "border-border/80",
          preview === undefined || failed ? "w-40" : "w-16",
        )}
      >
        {failed ? (
          <div className="flex size-full items-center text-error-foreground">
            {again !== undefined && (
              <Button
                size="icon-xs"
                variant="ghost-muted"
                className="ms-1 -me-1 shrink-0"
                aria-label={`Try ${name} again`}
                onClick={again}
              >
                <RotateCwIcon />
              </Button>
            )}
            <Named icon={again === undefined ? FileIcon : undefined} name={state.reason} says={undefined} />
          </div>
        ) : preview === undefined ? (
          <Named
            icon={at === undefined ? FileIcon : FileSymlinkIcon}
            name={name}
            says={
              at === undefined
                ? percent === undefined
                  ? undefined
                  : `${percent} %`
                : isTicket
                  ? "Read only"
                  : `on ${at}`
            }
          />
        ) : (
          <PreviewPicture name={name} url={preview} className="block size-full">
            <img src={preview} alt={name} {...pictureNamed(name)} className="size-full object-cover" />
          </PreviewPicture>
        )}
        {state._tag === "Uploading" && (preview !== undefined || percent === undefined) && (
          <span className="pointer-events-none absolute inset-0 grid place-items-center bg-background/60 text-xs font-medium tabular-nums">
            {percent === undefined ? <Spinner size="sm" /> : `${percent} %`}
          </span>
        )}
        <RemoveTile name={name} onRemove={onRemove} />
      </li>
    </Tip>
  );
}
