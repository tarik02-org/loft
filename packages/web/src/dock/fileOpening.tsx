import type { FileAddress } from "@loft/domain/FilePlace";
import type { ProjectId } from "@loft/domain/Project";
import { FileNamesContext } from "@loft/ui/FileName";
import type { FileNames } from "@loft/ui/FileName";
import type { NamedFile } from "@loft/utils/fileNames";
import { createContext, useMemo } from "react";
import type { ReactNode } from "react";

import { namedFile } from "@loft/client/queries/environmentFiles";
import { showFile, showHeading } from "#/dock/opening.ts";
import type { Arrangement } from "#/dock/Arrangement.ts";
import type { Press } from "@loft/client/tabs/placement";
import { pressNow } from "#/dock/press.ts";

/** Opens a file in a tab. Without a press, as the person has pressed something just now. */
export type OpenFile = (address: FileAddress, press?: Press) => void;
export const OpenFileContext = createContext<OpenFile>(() => undefined);

/** Lets everything in a tab open files: by their addresses, and as somebody wrote them in a text. */
export function FileOpening({
  dock,
  projectId,
  children,
}: {
  readonly dock: Arrangement;
  readonly projectId: ProjectId;
  readonly children: ReactNode;
}) {
  const open = useMemo(
    (): OpenFile => (address, press) => {
      showFile(dock, address, undefined, press === undefined ? {} : { press });
    },
    [dock],
  );
  const names = useMemo((): FileNames => {
    // Who does not answer has no file to show. The next time somebody points at it, it is asked again.
    const find = ({ line: _line, heading: _heading, ...file }: NamedFile) =>
      namedFile(projectId, file).catch(() => null);
    return {
      has: (file) => find(file).then((address) => address !== null),
      open: (file) => {
        // It takes longer to find than a press is remembered.
        const press = pressNow();
        const show = (address: Awaited<ReturnType<typeof find>>) => {
          if (address !== null && file.heading !== undefined) {
            showHeading(dock, address, file.heading, { press });
          } else if (address !== null) {
            showFile(dock, address, file.line, { press });
          }
        };
        void find(file).then(show);
      },
    };
  }, [dock, projectId]);
  return (
    <OpenFileContext value={open}>
      <FileNamesContext value={names}>{children}</FileNamesContext>
    </OpenFileContext>
  );
}
