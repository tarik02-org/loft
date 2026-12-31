import type { FileAddress } from "@loft/domain/FilePlace";
import { showHidden } from "@loft/domain/hiddenText";
import type { ProjectId } from "@loft/domain/Project";
import * as UrlPath from "@loft/utils/UrlPath";

import { isPicture } from "#/files/markdownFiles.ts";
import { LONGEST_TEXT } from "#/files/shown.ts";
import { useFileStat } from "#/queries/environmentFiles.ts";
import { useText, useWorkspaceFiles } from "#/queries/files.ts";

/** What there is of a file now, followed while somebody looks; `null` for one that is gone. */
export function useFileNow(projectId: ProjectId, { place, path }: FileAddress, shown: boolean) {
  const kept = useWorkspaceFiles(projectId, shown && place === null);
  const there = useFileStat(projectId, place, path, shown);
  if (place !== null) {
    return { file: there.data, error: there.error };
  }
  const file = kept.data?.find((one) => one.path === path);
  return { file: kept.data === undefined ? undefined : (file ?? null), error: kept.error };
}

export type FileContent =
  | { readonly _tag: "Coming" }
  | { readonly _tag: "Picture"; readonly url: string }
  /** As it is in the file, and with signs for the characters that nobody sees. */
  | { readonly _tag: "Text"; readonly text: string; readonly code: string }
  | { readonly _tag: "Said"; readonly words: string };

export interface FileOf {
  readonly path: string;
  readonly size: number;
  readonly url: string;
  /** Another one when what is in it has changed. */
  readonly version: number;
}

/** What is in a file, as far as it can be shown. Nothing is read without one. */
export function useFileContent(file: FileOf | undefined): FileContent {
  const { path = "", size = 0, url = "", version = 0 } = file ?? {};
  const picture = isPicture(path);
  const readable = !picture && size <= LONGEST_TEXT;
  const { data, error } = useText(url, version, file !== undefined && readable);
  if (picture) {
    return { _tag: "Picture", url: UrlPath.make`${UrlPath.raw(url)}&at=${version}` };
  }
  if (error !== null || !readable || data === null) {
    return {
      _tag: "Said",
      words: error?.message ?? (readable ? "This isn't a text file." : "This file is too long to show here."),
    };
  }
  return data === undefined
    ? { _tag: "Coming" }
    : { _tag: "Text", text: data, code: showHidden(data).replace(/\n$/, "") };
}
