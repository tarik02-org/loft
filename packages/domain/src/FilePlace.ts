import * as Fnv1a from "effect/encoding/Fnv1a";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Schema from "effect/Schema";

import { EnvironmentId } from "./Environment.ts";
import { ProjectId } from "./Project.ts";
import { RepositoryId } from "./Repository.ts";

/**
 * Where a project has files, beside those that it keeps on the server: one of its folders, or the home folder there.
 * Any of its folders is called a repository here, as messages and layouts from before have them so.
 */
export const FilePlace = Schema.Union([
  Schema.TaggedStruct("Repository", { repositoryId: RepositoryId }),
  Schema.TaggedStruct("Environment", { environmentId: EnvironmentId }),
]);
export type FilePlace = typeof FilePlace.Type;

/**
 * A file of a project: in a place by its path from there, or among those kept on the server by its full path. In a
 * mention it may be a folder, whose path ends with a slash; that of the place itself is empty.
 */
export const FileAddress = Schema.Struct({ place: Schema.NullOr(FilePlace), path: Schema.String });
export type FileAddress = typeof FileAddress.Type;

const SHARED = "shared";

/** A place in few signs, also for what the project keeps on the server. */
export const placeKey = (place: FilePlace | null): string =>
  place === null
    ? SHARED
    : place._tag === "Repository"
      ? `repository:${place.repositoryId}`
      : `environment:${place.environmentId}`;

/** What a file is called in a mention: `<project>/<place>/<path>`. */
export const fileId = (projectId: ProjectId, { place, path }: FileAddress): string =>
  `${projectId}/${placeKey(place)}/${path}`;

/** Where the server has the content of a file that is in a place. */
export const placeFileUrl = (projectId: ProjectId, place: FilePlace, path: string): string => {
  const file = UrlPath.raw(UrlPath.make`/api/projects/${projectId}/file?path=${path}`);
  return place._tag === "Repository"
    ? UrlPath.make`${file}&repository=${place.repositoryId}`
    : UrlPath.make`${file}&environment=${place.environmentId}`;
};

export const isFolderPath = (path: string): boolean => path === "" || path.endsWith("/");

const ID = /^(?<project>[\w-]+)\/(?:shared\/(?=.)|(?<kind>repository|environment):(?<of>[\w-]+)\/)(?<path>.*)$/s;

export function parseFileId(id: string): (FileAddress & { readonly projectId: ProjectId }) | undefined {
  const { project, kind, of, path } = ID.exec(id)?.groups ?? {};
  if (project === undefined || path === undefined) {
    return undefined;
  }
  const place: FilePlace | null =
    kind === undefined || of === undefined
      ? null
      : kind === "repository"
        ? { _tag: "Repository", repositoryId: RepositoryId.make(of) }
        : { _tag: "Environment", environmentId: EnvironmentId.make(of) };
  return { projectId: ProjectId.make(project), place, path };
}

/** A file as somebody wrote it, such as `src/main.ts` in the output of a command. */
export const NamedFile = Schema.Struct({
  name: Schema.NonEmptyString,
  /** The environment by its name, or `workspace`; any that the project has without it. */
  at: Schema.optionalKey(Schema.String),
  /** The folder it is told from, if that is known. */
  from: Schema.optionalKey(Schema.String),
});
export type NamedFile = typeof NamedFile.Type;

/** What a path names there. A link is told as what it leads to. */
export const FileEntry = Schema.Struct({
  name: Schema.String,
  kind: Schema.Literals(["file", "directory"]),
  size: Schema.Finite,
  /** In milliseconds since the epoch. */
  modifiedAt: Schema.Finite,
});
export type FileEntry = typeof FileEntry.Type;

export const Folder = Schema.Struct({
  entries: Schema.Array(
    Schema.Struct({
      ...FileEntry.fields,
      /** Whether git leaves it out. What is in such a folder is not told to be. */
      isIgnored: Schema.Boolean,
    }),
  ),
  /** Whether there is more in it. */
  isCut: Schema.Boolean,
});
export type Folder = typeof Folder.Type;

export const FoundFiles = Schema.Struct({
  /** From the place's folder, the best first. */
  paths: Schema.Array(Schema.String),
  /** Whether all of the place was looked through by now. Until then, ask again. */
  isWhole: Schema.Boolean,
});
export type FoundFiles = typeof FoundFiles.Type;

/** Why it cannot be read, as the environment says it. */
export class FileUnreadable extends Schema.TaggedError<FileUnreadable>()("FileUnreadable", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

/** The most of a text that a person changes at once. */
export const LONGEST_EDITED = 1024 * 1024;

/** Stands for a text, to tell it from another one without having it. */
export const markOfText = (text: string): string => `${text.length}-${Fnv1a.hash32(text).toString(36)}`;

/** What a person has made of the text of a file. */
export const EditedText = Schema.Struct({
  /**
   * The mark of the text that they began with; `null` for a file that was not there. Nothing is written if there is
   * another one by now.
   */
  before: Schema.NullOr(Schema.String.check(Schema.isMaxLength(50))),
  text: Schema.String.check(Schema.isMaxLength(LONGEST_EDITED)),
});
export type EditedText = typeof EditedText.Type;

/** Somebody else has changed the file, so it was left as it is. */
export class FileMovedOn extends Schema.TaggedError<FileMovedOn>()("FileMovedOn", {}) {
  override get message(): string {
    return "The file was changed elsewhere";
  }
}
