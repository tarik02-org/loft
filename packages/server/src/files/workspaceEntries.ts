import type * as Project from "@loft/domain/Project";
import { ATTACHMENTS, FileProblem, HOME, isOnlyRead, SKILLS } from "@loft/domain/WorkspaceFile";
import * as Effect from "effect/Effect";

import { ask } from "@loft/database/Store";
import * as PosixPath from "@loft/utils/PosixPath";
import { attachmentPaths } from "./attachmentPaths.ts";
import { Attachments } from "./Attachments.ts";
import { stepsTo } from "./paths.ts";
import { SkillFiles } from "./SkillFiles.ts";
import type { WorkspaceEntry } from "./WorkspaceFiles.ts";
import { WorkspaceFileStore } from "./WorkspaceFileStore.ts";

const LINKS_FOLLOWED = 40;
/** What fits in an index entry of PostgreSQL. */
const PATH_BYTES = 1024;

export const FOLDER_MODE = 0o755;

/** Those that are there without anyone having made them. */
export const ROOTS: ReadonlyMap<string, WorkspaceEntry> = new Map(
  ["/", HOME, "/tmp", ATTACHMENTS, SKILLS].map((path) => [
    path,
    { path, kind: "directory", size: 0, modifiedAt: 0, mode: FOLDER_MODE, target: null },
  ]),
);

interface Found {
  /** With every link on the way followed. */
  readonly path: string;
  /** None when only its folder is there. */
  readonly entry: WorkspaceEntry | undefined;
}

export const problem = (code: FileProblem["code"], path: string) => new FileProblem({ code, path });

/** Where something may be put, changed or taken away. */
export const writable = (path: string, asked: string) =>
  isOnlyRead(path)
    ? Effect.fail(problem("EROFS", asked))
    : new TextEncoder().encode(path).length > PATH_BYTES
      ? Effect.fail(problem("ENAMETOOLONG", asked))
      : Effect.void;

/** Files that nobody can write, with the folders below the first one that they are in. */
const withFolders = (files: ReadonlyArray<WorkspaceEntry>): ReadonlyArray<WorkspaceEntry> => {
  const entries = new Map<string, WorkspaceEntry>();
  for (const file of files) {
    for (const path of stepsTo(PosixPath.parent(file.path)).slice(1)) {
      entries.set(path, {
        path,
        kind: "directory",
        size: 0,
        modifiedAt: file.modifiedAt,
        mode: 0o555,
        target: null,
      });
    }
    entries.set(file.path, file);
  }
  return [...entries.values()];
};

/** What there is at which path: what was written, and the attachments and skills that are there without a copy. */
export const makeWorkspaceEntries = Effect.fn("makeWorkspaceEntries")(function* () {
  const files = yield* WorkspaceFileStore;
  const attachments = yield* Attachments;
  const skills = yield* SkillFiles;

  const attached = (id: Project.ProjectId) =>
    Effect.map(
      attachments.list(id),
      // One that is gone keeps its path, so that no other gets it, and so does a link, which may become a copy.
      (newestFirst) => new Map([...attachmentPaths(newestFirst.toReversed())].filter(([, { isStored }]) => isStored)),
    );
  const attachedEntries = (id: Project.ProjectId) =>
    Effect.map(attached(id), (paths) =>
      withFolders(
        [...paths].map(([path, { size }]) => ({ path, kind: "file", size, modifiedAt: 0, mode: 0o444, target: null })),
      ),
    );

  /** The files of the skills it is offered, which it has no copy of, by path. */
  const skillFiles = (id: Project.ProjectId) =>
    Effect.map(
      Effect.catchTag(skills.offeredFiles(id), "NotFound", () => Effect.succeed([])),
      (offered) => new Map(offered.map((file) => [file.path, file])),
    );
  const skillEntries = (id: Project.ProjectId) =>
    Effect.map(skillFiles(id), (offered) =>
      withFolders(
        [...offered.values()].map(({ path, size, isExecutable, modifiedAt }) => ({
          path,
          kind: "file",
          size,
          modifiedAt,
          mode: isExecutable ? 0o555 : 0o444,
          target: null,
        })),
      ),
    );

  /** What there is at these paths. */
  const entriesAt = Effect.fnUntraced(function* (id: Project.ProjectId, paths: ReadonlyArray<string>) {
    const found = new Map(ROOTS);
    if (paths.some((path) => !ROOTS.has(path))) {
      for (const row of yield* ask(files.at(id, paths))) {
        found.set(row.path, row);
      }
    }
    if (paths.some((path) => path.startsWith(`${ATTACHMENTS}/`))) {
      for (const entry of yield* attachedEntries(id)) {
        found.set(entry.path, entry);
      }
    }
    if (paths.some((path) => path.startsWith(`${SKILLS}/`))) {
      for (const entry of yield* skillEntries(id)) {
        found.set(entry.path, entry);
      }
    }
    return found;
  });

  /** Follows the links on the way, and the last one too if asked. All but the last step must be there. */
  const resolve = Effect.fnUntraced(function* (id: Project.ProjectId, asked: string, follow: boolean) {
    let path = PosixPath.normalize(asked);
    for (let followed = 0; followed <= LINKS_FOLLOWED; followed += 1) {
      const steps = stepsTo(path);
      const found = yield* entriesAt(id, steps);
      let next: string | undefined;
      for (const step of steps) {
        const entry = found.get(step);
        const isLast = step === path;
        if (entry?.kind === "symlink" && (follow || !isLast)) {
          next = PosixPath.normalize(`${entry.target ?? ""}${path.slice(step.length)}`, PosixPath.parent(step));
          break;
        }
        if (!isLast && entry?.kind !== "directory") {
          return yield* problem(entry === undefined ? "ENOENT" : "ENOTDIR", asked);
        }
      }
      if (next === undefined) {
        const answer: Found = { path, entry: found.get(path) };
        return answer;
      }
      path = next;
    }
    return yield* problem("ELOOP", asked);
  });

  const existing = Effect.fnUntraced(function* (id: Project.ProjectId, path: string, follow: boolean) {
    const { entry } = yield* resolve(id, path, follow);
    return entry ?? (yield* problem("ENOENT", path));
  });

  const childrenOf = Effect.fnUntraced(function* (id: Project.ProjectId, folder: string) {
    if (PosixPath.isWithin(folder, ATTACHMENTS)) {
      return (yield* attachedEntries(id)).filter(({ path }) => PosixPath.parent(path) === folder);
    }
    if (PosixPath.isWithin(folder, SKILLS)) {
      return (yield* skillEntries(id)).filter(({ path }) => PosixPath.parent(path) === folder);
    }
    const roots = [...ROOTS.values()].filter(({ path }) => path !== "/" && PosixPath.parent(path) === folder);
    return [...roots, ...(yield* ask(files.in(id, folder)))];
  });

  const all = Effect.fnUntraced(function* (id: Project.ProjectId) {
    const roots = [...ROOTS.values()].filter(({ path }) => path !== "/");
    return [...roots, ...(yield* attachedEntries(id)), ...(yield* skillEntries(id)), ...(yield* ask(files.of(id)))];
  });

  return { all, attached, skillFiles, resolve, existing, childrenOf };
});
