import { HOME } from "@loft/domain/WorkspaceFile";
import { useState } from "react";
import type { DragEvent } from "react";

import { rowUnder } from "@loft/ui/rowUnder";
import { rowAt } from "@loft/client/files/filePlaces";
import type { Row } from "@loft/client/files/filePlaces";
import { dropFolder, sharedPath } from "@loft/client/files/fileRows";
import type { FilesShown } from "@loft/client/files/fileRows";

/** Takes files that are dragged over the tree from outside, for the folder under them. */
export function useFileDrop(
  { places, shared }: Pick<FilesShown, "places" | "shared">,
  onFiles: (folder: string, files: ReadonlyArray<File>) => void,
) {
  /** What is dragged over: the folder that it goes to, or none where it cannot. */
  const [dragged, setDragged] = useState<{ readonly to: Row | undefined }>();
  const folder = dragged?.to === undefined ? undefined : (sharedPath(shared, dragged.to) ?? HOME);
  return {
    /** Nothing while nothing is dragged. */
    dragged: dragged === undefined ? undefined : { to: dragged.to, folder },
    props: {
      onDragOver: (event: DragEvent) => {
        if (!event.dataTransfer.types.includes("Files")) {
          return;
        }
        event.preventDefault();
        const under = rowUnder(event.nativeEvent);
        const row = under === undefined ? undefined : rowAt(places, under);
        event.dataTransfer.dropEffect = row !== undefined && row.place.at !== null ? "none" : "copy";
        setDragged({ to: dropFolder({ places, shared }, row) });
      },
      onDragLeave: (event: DragEvent) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
          setDragged(undefined);
        }
      },
      onDrop: (event: DragEvent) => {
        event.preventDefault();
        setDragged(undefined);
        if (folder !== undefined) {
          onFiles(folder, [...event.dataTransfer.files]);
        }
      },
    },
  };
}
