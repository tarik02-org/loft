import * as PosixPath from "@loft/utils/PosixPath";
import * as Schema from "effect/Schema";

/** What agents call a project's own files where they name an environment, so none may have the name. */
export const WORKSPACE = "workspace";

/** Where commands start in a project's own files. */
export const HOME = "/workspace";

/** Where attachments are among them. Nothing can be written there. */
export const ATTACHMENTS = "/attachments";

/** Where the skills are that agents are offered. Nothing can be written there. */
export const SKILLS = "/skills";

/** Whether nobody can change what is at a path, or put something there. */
export const isOnlyRead = (path: string): boolean =>
  PosixPath.isWithin(path, ATTACHMENTS) || PosixPath.isWithin(path, SKILLS);

export const FileKind = Schema.Literals(["file", "directory", "symlink"]);
export type FileKind = typeof FileKind.Type;

/** Something a project keeps on the server, for its agents to work with and to hand to each other. */
export const WorkspaceFile = Schema.Struct({
  /** From the root, without a slash at the end. */
  path: Schema.String,
  kind: FileKind,
  size: Schema.Int,
  /** In milliseconds since the epoch. */
  modifiedAt: Schema.Finite,
});
export type WorkspaceFile = typeof WorkspaceFile.Type;

export const MAX_FILE_SIZE = 100 * 1024 * 1024;
/** Of a file that a program reads at once. Larger ones are for the tools that take them a piece at a time. */
export const MAX_READ_SIZE = 50 * 1024 * 1024;
export const MAX_TOTAL_SIZE = 200 * 1024 * 1024;
export const MAX_FILES = 10_000;

/** Why something could not be done with a file, by the names systems have for it. */
export class FileProblem extends Schema.TaggedError<FileProblem>()("FileProblem", {
  code: Schema.Literals([
    "ENOENT",
    "EEXIST",
    "ENOTDIR",
    "EISDIR",
    "ENOTEMPTY",
    "EINVAL",
    "ELOOP",
    "EROFS",
    "EFBIG",
    "EIO",
    "ENOSPC",
    "ENAMETOOLONG",
  ]),
  path: Schema.String,
}) {
  get reason() {
    return { _tag: this.code };
  }

  override get message(): string {
    return `${this.code}: ${MEANINGS[this.code]}, '${this.path}'`;
  }
}

// As Node words them: programs look for these texts.
const MEANINGS = {
  ENOENT: "no such file or directory",
  EEXIST: "file already exists",
  ENOTDIR: "not a directory",
  EISDIR: "illegal operation on a directory",
  ENOTEMPTY: "directory not empty",
  EINVAL: "invalid argument",
  ELOOP: "too many symbolic links encountered",
  EROFS: "read-only file system",
  EFBIG: `file too large, ${MAX_FILE_SIZE / 1024 / 1024} MB is the most to write and ${MAX_READ_SIZE / 1024 / 1024} MB to read at once`,
  EIO: "i/o error, it cannot be read from where it is stored",
  ENOSPC: "no space left in the workspace",
  ENAMETOOLONG: "name too long",
} as const;
