import { canBeShown } from "@loft/client/files/shown";
import { attachmentUrl, fileNow, troubleOf } from "@loft/client/queries/files";
import type { Attachment, AttachmentNow } from "@loft/domain/Attachment";
import { mediaKindOf } from "@loft/domain/mimeType";
import { useStart } from "@loft/plugin/client/start";
import { download } from "@loft/ui/download";
import { FileNamesContext } from "@loft/ui/FileName";
import type { Media } from "@loft/ui/media";
import * as Effect from "effect/Effect";
import { useContext } from "react";

import { OpenFileContext } from "#/dock/fileOpening.tsx";
import { pressNow } from "#/dock/press.ts";
import type { Press } from "@loft/client/tabs/placement";

/** Where a project has it in its own files, if it does. */
const pathNow = ({ id }: Attachment, now: AttachmentNow | undefined): Effect.Effect<string | undefined> =>
  typeof now?.path === "string"
    ? Effect.succeed(now.path)
    : fileNow(id).pipe(
        Effect.map((known) => known?.path ?? undefined),
        Effect.orElseSucceed(() => undefined),
      );

/** Shows a file of the conversation, or saves it, and tells why if neither can be. */
export function useFileWays() {
  const names = useContext(FileNamesContext);
  const openFile = useContext(OpenFileContext);

  return (file: Attachment, now: AttachmentNow | undefined, tell: (trouble: string | undefined) => void) => {
    const url = attachmentUrl(file.id);
    const link = now?.link ?? null;
    const isShown = canBeShown({ name: file.name, size: now?.size ?? file.size });
    const look = (then: () => void) =>
      Effect.map(troubleOf(url), (said) => {
        tell(said);
        if (said === undefined) {
          then();
        }
      });
    const save = look(() => {
      download(url, file.name);
    });
    /** In a tab, or to the person's own disk if none can show it, or the project does not have its folder. */
    const open = (press: Press): Effect.Effect<void> => {
      if (isShown && link !== null && names !== undefined) {
        const there = { name: link.path, at: link.environment };
        names.open(there);
        return Effect.flatMap(
          Effect.promise(() => names.has(there)),
          (isThere) => (isThere ? Effect.void : save),
        );
      }
      if (isShown && link === null) {
        return Effect.flatMap(pathNow(file, now), (path) => {
          if (path === undefined) {
            return save;
          }
          openFile({ place: null, path }, press);
          return Effect.void;
        });
      }
      return save;
    };
    return { url, link, isShown, look, save, open };
  };
}

/** The viewer asks by itself why it can't show one. */
const nobody = () => undefined;

/** Files of a conversation as the viewer has them; nothing for one that is no picture and no video. */
export function useAttachedMedia() {
  const waysOf = useFileWays();
  const start = useStart();

  return (file: Attachment, now?: AttachmentNow): Media | undefined => {
    const kind = mediaKindOf(file);
    if (kind === undefined) {
      return undefined;
    }
    const { url, isShown, save } = waysOf(file, now, nobody);
    return {
      id: file.id,
      kind,
      url,
      name: file.name,
      openTab: isShown
        ? () => {
            // It may take longer to find than a press is remembered.
            const press = pressNow();
            start(
              (now === undefined ? Effect.orElseSucceed(fileNow(file.id), () => undefined) : Effect.succeed(now)).pipe(
                Effect.flatMap((known) => waysOf(file, known, nobody).open(press)),
              ),
            );
          }
        : undefined,
      download: () => {
        start(save);
      },
      why: (tell) => {
        start(
          Effect.map(troubleOf(url), (said) => {
            if (said !== undefined) {
              tell(said);
            }
          }),
        );
      },
    };
  };
}
