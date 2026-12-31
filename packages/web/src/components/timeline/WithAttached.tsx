import { attachmentUrl, useFilesNow } from "@loft/client/queries/files";
import type { RowOf } from "@loft/client/timeline/row";
import { isImage } from "@loft/domain/Attachment";
import type { Attachment } from "@loft/domain/Attachment";
import type { Mention } from "@loft/domain/Mention";
import { CaptureInText } from "@loft/ui/CaptureTile";
import { AttachedContext } from "@loft/ui/MentionChip";
import type { ReactNode } from "react";

import { FileInText } from "#/components/timeline/Files.tsx";

/** What of a capture is shown, in its tile and where the text speaks of it. */
export const capturedFiles = (files: ReadonlyArray<Attachment>, now: ReturnType<typeof useFilesNow>) =>
  files.map((file) => ({
    id: file.id,
    name: file.name,
    preview: isImage(file) && now.get(file.id)?.state !== "Gone" ? attachmentUrl(file.id) : undefined,
    state: { _tag: "Done" as const, attachment: file },
  }));

const NO_CAPTURES: RowOf<"user">["captures"] = [];

interface WithAttachedProps {
  readonly files: ReadonlyArray<Attachment>;
  readonly captures?: RowOf<"user">["captures"];
  /** All of the text of a capture, of which the row may have only the beginning. */
  readonly textOf?: (index: number) => ReactNode;
  readonly children: ReactNode;
}

/** Has a text that was sent open what came with it, where it speaks of that. */
export function WithAttached({ files, captures = NO_CAPTURES, textOf, children }: WithAttachedProps) {
  // As the tiles ask, so that nothing is asked twice.
  const now = useFilesNow(files);
  const nowOfCaptures = useFilesNow(captures.flatMap((one) => one.files));
  const draw = (mention: Mention) => {
    const { id, label } = mention;
    const file = files.find((one) => one.id === id);
    const index = captures.findIndex((one) => one.id === id);
    const capture = captures[index];
    return file !== undefined ? (
      <FileInText file={file} now={now.get(file.id)} />
    ) : capture !== undefined ? (
      <CaptureInText
        mention={mention}
        capture={capture}
        body={textOf?.(index)}
        files={capturedFiles(capture.files, nowOfCaptures)}
      />
    ) : (
      label
    );
  };
  return <AttachedContext value={draw}>{children}</AttachedContext>;
}
