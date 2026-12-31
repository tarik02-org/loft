import { showHidden } from "@loft/domain/hiddenText";
import { processPatch } from "@pierre/diffs";
import { FileDiff } from "@pierre/diffs/react";
import type { ReactNode } from "react";

import { TextDiff, useDiffOptions } from "#/changes/TextDiff.tsx";

interface EditDiffProps {
  readonly path: string;
  readonly before: string;
  readonly after: string;
}

/** An edit names a part of a file, which does not end where the part does. */
const endLine = (text: string) => (text === "" || text.endsWith("\n") ? text : `${text}\n`);

/** What a call changed in a file. */
export const EditDiff = ({ path, before, after }: EditDiffProps) => (
  <TextDiff name={path} before={endLine(before)} after={endLine(after)} isPart={before !== ""} />
);

/** A patch as printed by git diff or git show, with the original line numbers. */
export function GitDiff({ text, fallback }: { readonly text: string; readonly fallback: ReactNode }) {
  const options = useDiffOptions();
  let patch;
  try {
    patch = processPatch(showHidden(text), { throwOnError: true });
  } catch {
    return fallback;
  }
  if (!patch.files.length || patch.files.some((file) => !file.hunks.length)) {
    return fallback;
  }
  return (
    <>
      {patch.patchMetadata && (
        <pre data-find="" data-answer="" className="font-mono wrap-anywhere whitespace-pre-wrap text-muted-foreground">
          {patch.patchMetadata.trimEnd()}
        </pre>
      )}
      {patch.files.map((file) => (
        <div key={file.name} className="space-y-1.5">
          <div data-find="" data-answer="" className="wrap-anywhere">
            {file.prevName && `${file.prevName} → `}
            {file.name}
          </div>
          <div className="overflow-hidden rounded-md border border-border/70 bg-muted/45 whitespace-normal">
            <FileDiff fileDiff={file} options={{ ...options, hunkSeparators: "simple" }} />
          </div>
        </div>
      ))}
    </>
  );
}
