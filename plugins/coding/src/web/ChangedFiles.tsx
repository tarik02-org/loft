import type { ChangesOf } from "@loft/domain/LineComment";
import type { ChangedFile } from "@loft/domain/Repository";
import { useIsAway } from "@loft/plugin/client/known";
import { useStart } from "@loft/plugin/client/start";
import { useTabs } from "@loft/plugin/client/Tabs";
import { ChangesPane } from "@loft/plugin/kit/ChangesPane";
import { useMemo } from "react";
import type { ComponentProps } from "react";

import type { PullFile } from "../contract/Forge.ts";
import { Unread } from "./listParts.tsx";
import { useCoding, useReadWhole } from "../client/coding.ts";
import { FILE_TAB } from "../client/tabs.ts";
import { fileAt, loadedOf } from "./pullFiles.ts";
import type { FilesAt } from "./pullFiles.ts";

interface ChangedFilesProps extends Pick<
  ComponentProps<typeof ChangesPane>,
  "notes" | "tree" | "left" | "saying" | "onlyNearChanges" | "seen" | "news"
> {
  /** Nothing while they are read. */
  readonly read: ReadonlyArray<PullFile> | undefined;
  readonly error: Error | null;
  /** Whose changes they are, for comments on their lines. */
  readonly of: ChangesOf;
  readonly at: FilesAt;
  /** Whether there are more than the host gives. */
  readonly isCut?: boolean;
}

const NO_FILES: ReadonlyArray<PullFile> = [];

/** What a pull request or a commit changes, as the Changes tab shows it. */
export function ChangedFiles({ read, error, of, at, isCut = false, ...pane }: ChangedFilesProps) {
  const isAway = useIsAway();
  const files = useMemo(
    () => read?.map(({ patch: _patch, blob: _blob, commit: _commit, ...file }): ChangedFile => file),
    [read],
  );
  const loaded = useMemo(() => loadedOf(read ?? NO_FILES, at.commit), [read, at.commit]);
  const readWhole = useReadWhole();
  const open = useOpenFile();
  const fileOf = (path: string) => read?.find((file) => file.path === path);
  if (read === undefined && isAway) {
    return <Unread error={error} what="These changes" />;
  }
  return (
    <ChangesPane
      of={of}
      files={files}
      loaded={loaded}
      problem={error?.message}
      nothing="No files are changed."
      isCut={isCut}
      readWhole={(path) => readWhole(fileAt(at, path, fileOf(path)))}
      opensDeleted
      onOpen={(path, line) => {
        const file = fileOf(path);
        open({ ...fileAt(at, path, file), ...(file?.kind === "Deleted" ? { wasDeleted: true } : {}) }, line);
      }}
      {...pane}
    />
  );
}

function useOpenFile() {
  const { wantedLines } = useCoding();
  const tabs = useTabs();
  const start = useStart();
  return (file: Parameters<typeof FILE_TAB.at>[0], line: number | undefined) => {
    if (line !== undefined) {
      wantedLines.want(JSON.stringify(file), { line });
    }
    start(tabs.open(FILE_TAB.at(file)));
  };
}
