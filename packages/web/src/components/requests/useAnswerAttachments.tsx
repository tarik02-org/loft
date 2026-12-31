import { useAlong } from "@loft/client/answering/useAlong";
import { useProjectOf } from "@loft/client/answering/useProjectOf";
import type { Mention } from "@loft/domain/Mention";
import type { Request } from "@loft/domain/Request";
import { Button } from "@loft/ui/button";
import { PaperclipIcon } from "lucide-react";
import { useRef } from "react";
import type { ClipboardEvent, DragEvent } from "react";

import { Attached, attachedLooks } from "#/components/composer/Attached.tsx";
import type { EditorHandle } from "#/components/editor/Editor.tsx";
import { useTickets } from "#/components/environments/useTickets.ts";
import { useZoneOf } from "@loft/client/finding/useZoneOf";

/** What goes with an answer, with how it is added and shown on the page. */
export function useAnswerAttachments(request: Request, leaveOut: (names: ReadonlyArray<string>) => void) {
  const { release } = useTickets();
  const along = useAlong(request, leaveOut, release);
  const picker = useRef<HTMLInputElement>(null);
  /** The field for words that somebody was at last, which speaks of the files that come. */
  const field = useRef<EditorHandle>(undefined);
  /** Those of questions that are answered in words alone. */
  const alone = useRef(new Set<EditorHandle>());
  const zoneId = useZoneOf(request);
  const projectId = useProjectOf(request)?.id;
  const { files, secrets, add, removeFile, removeSecret } = along;
  const put = (mentions: ReadonlyArray<Mention>) => {
    // Without one, it is clear where they belong only if there is one field.
    const [only, ...others] = alone.current;
    (field.current ?? (others.length === 0 ? only : undefined))?.insertAttached(mentions);
  };
  return {
    ...along,
    zoneId,
    projectId,
    looks: attachedLooks(files, []),
    noteField: (at: EditorHandle | undefined) => {
      field.current = at;
    },
    noteAlone: (at: EditorHandle): (() => void) => {
      alone.current.add(at);
      return () => {
        alone.current.delete(at);
      };
    },
    /** For the card, which takes files wherever they are dropped on it. */
    taking: {
      onPaste: (event: ClipboardEvent) => {
        // A field for words has taken them already, if they came into it.
        if (!event.defaultPrevented && event.clipboardData.files.length > 0) {
          event.preventDefault();
          put(add([...event.clipboardData.files]));
        }
      },
      onDragOver: (event: DragEvent) => {
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
        }
      },
      onDrop: (event: DragEvent) => {
        if (!event.defaultPrevented && event.dataTransfer.files.length > 0) {
          event.preventDefault();
          put(add([...event.dataTransfer.files]));
        }
      },
    },
    button: (
      <>
        <Button
          size="icon-sm"
          variant="ghost-muted"
          className="ms-auto"
          aria-label="Add files"
          title="Add files"
          onClick={() => picker.current?.click()}
        >
          <PaperclipIcon />
        </Button>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            put(add([...(event.currentTarget.files ?? [])]));
            // So the same file can be chosen again.
            event.currentTarget.value = "";
          }}
        />
      </>
    ),
    shown: (files.length > 0 || secrets.length > 0) && (
      <div className="*:mb-0">
        <Attached
          captures={[]}
          secrets={secrets}
          uploads={files}
          onRemoveCapture={() => undefined}
          onRemoveSecret={removeSecret}
          onRemoveUpload={removeFile}
        />
      </div>
    ),
  };
}
export type AnswerAttachments = ReturnType<typeof useAnswerAttachments>;
