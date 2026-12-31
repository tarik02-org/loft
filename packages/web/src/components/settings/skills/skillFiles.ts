import type { RepositoryPlace, Skill, SkillFile } from "@loft/domain/Skill";
import * as PosixPath from "@loft/utils/PosixPath";
import * as PercentCode from "@loft/utils/PercentCode";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Zip from "effect/encoding/Zip";

/** The page of a folder on GitHub or GitLab, as people copy it from the browser. */
const FOLDER_PAGE =
  /^(?<url>https?:\/\/[^/]+\/.+?)(?:\/-)?\/(?:tree|blob)\/(?<ref>[^/]+)(?:\/(?<folder>.*?))?(?:\/?SKILL\.md)?\/?$/;

/** The address, the branch and the folder in what was typed as an address. */
export function repositoryIn(typed: string): Pick<RepositoryPlace, "url" | "ref" | "folder"> {
  const { url, ref, folder = "" } = FOLDER_PAGE.exec(typed)?.groups ?? {};
  return url === undefined || ref === undefined
    ? { url: typed.replace(/\/+$/, ""), ref: null, folder: "" }
    : { url, ref, folder: Option.getOrElse(PercentCode.decode(folder), () => folder) };
}

/** What a repository is called, by its address. */
export const repositoryName = (url: string): string => PosixPath.name(`/${url.replace(/\.git$/, "")}`);

/** Seven digits tell one commit from another, as git shows them. */
export const versionText = ({ commit, digest }: Skill["current"]): string => (commit ?? digest).slice(0, 7);

const SCRIPTS = /\.(?:sh|bash|zsh|py|rb|pl|js|mjs|cjs|ts|mts|php|lua|ps1|bat|cmd|exe|jar)$/i;
/** Whether an agent may run it, by its mode or its name. */
export const isProgram = ({ path, isExecutable }: Pick<SkillFile, "path" | "isExecutable">): boolean =>
  isExecutable || SCRIPTS.test(path);

export interface FileChange {
  readonly path: string;
  /** None for a file that was added. */
  readonly before: SkillFile | undefined;
  /** None for a file that was removed. */
  readonly after: SkillFile | undefined;
}

/** The files that differ between two versions. */
export function changedFiles(
  before: ReadonlyArray<SkillFile>,
  after: ReadonlyArray<SkillFile>,
): ReadonlyArray<FileChange> {
  const [old, now] = [before, after].map((files) => new Map(files.map((file) => [file.path, file])));
  return [...new Set([...before, ...after].map(({ path }) => path))]
    .map((path) => ({ path, before: old?.get(path), after: now?.get(path) }))
    .filter((change) => {
      const { before: one, after: other } = change;
      return one?.digest !== other?.digest || one?.isExecutable !== other?.isExecutable;
    })
    .toSorted((one, other) => (one.path < other.path ? -1 : 1));
}

/** A folder as the archive the server takes. */
export const packed = (files: ReadonlyArray<File>) =>
  Stream.fromIterable(files).pipe(
    Stream.mapEffect((file) =>
      Effect.map(
        Effect.promise(() => file.arrayBuffer()),
        (bytes) => Zip.file(file.webkitRelativePath || file.name, new Uint8Array(bytes)),
      ),
    ),
    Stream.pipeThroughChannel(Zip.encode()),
    Stream.runCollect,
    Effect.map((chunks) => new Blob([...chunks].map((chunk) => Uint8Array.from(chunk)))),
  );
