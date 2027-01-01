import type { AttachmentId } from "@loft/domain/Attachment";
import { isFolderPath, parseFileId } from "@loft/domain/FilePlace";
import { ProjectId } from "@loft/domain/Project";
import { SKILLS } from "@loft/domain/WorkspaceFile";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { pathsOf } from "../files/attachmentPaths.ts";
import { Attachments } from "../files/Attachments.ts";
import { PlaceFiles } from "../files/PlaceFiles.ts";
import { WorkspaceFiles } from "../files/WorkspaceFiles.ts";
import { Folders } from "../folders/Folders.ts";
import { Projects } from "../projects/Projects.ts";
import type { Asker } from "../threads/readable.ts";
import type { Reach } from "./mentionTool.ts";

/** Of the files that are listed of a project. */
const MOST_FILES = 300;

/** Of what is in a folder. */
const MOST_NAMES = 100;

const listed = (lines: ReadonlyArray<string>, most = MOST_FILES): string =>
  [...lines.slice(0, most), ...(lines.length > most ? [`[and ${lines.length - most} more]`] : [])].join("\n");

interface Entry {
  readonly name: string;
  readonly kind: string;
}
/** Only names, and only of what is at its top: who needs more looks there. */
const topOf = (entries: ReadonlyArray<Entry>, isCut = false): string =>
  entries.length === 0
    ? "It is empty."
    : [
        "In it:",
        listed(entries.map(({ name, kind }) => (kind === "directory" ? `${name}/` : name)).toSorted(), MOST_NAMES),
        ...(isCut ? ["[there are more]"] : []),
      ].join("\n");

/** Tells an agent of files and folders that a message links to: where they are, and seldom what is in them. */
export const makeMentionedPlaces = Effect.fn("makeMentionedPlaces")(function* (projectId: ProjectId, reach: Reach) {
  const projects = yield* Projects;
  const catalog = yield* Catalog;
  const files = yield* WorkspaceFiles;
  const attachments = yield* Attachments;
  const placeFiles = yield* PlaceFiles;
  const folders = yield* Folders;

  // Skills are mounted for agents here, not shared with other projects in the zone.
  const entriesOf = (of: ProjectId) =>
    Effect.map(files.all(of), (all) =>
      of === projectId ? all : all.filter(({ path }) => !PosixPath.isWithin(path, SKILLS)),
    );

  return {
    files: Effect.fnUntraced(function* (id: string, call: Asker) {
      const of = ProjectId.make(id);
      yield* reach.project(of, call);
      const all = (yield* entriesOf(of)).filter((entry) => entry.kind === "file");
      return [
        of === projectId
          ? "# Files of this conversation, at `workspace`"
          : "# Files of another conversation. You see only their names: ask an agent there for one, with `tell_thread`, or the person",
        all.length === 0 ? "There are none." : listed(all.map(({ path, size }) => `${path} (${size} bytes)`)),
      ].join("\n\n");
    }),
    /** A file that came with a message. */
    attachment: Effect.fnUntraced(function* (id: AttachmentId, call: Asker) {
      // One of a project that began as a thread elsewhere is in both.
      const path = pathsOf(yield* attachments.list(projectId)).get(id);
      if (path !== undefined) {
        return `# File: ${path}\n\nIt came with a message: \`read\` it there. Without an environment in its path, that is at \`workspace\`.`;
      }
      const { projectId: of, name } = yield* attachments.get(id);
      if (of === null) {
        return yield* reach.gone;
      }
      yield* reach.project(of, call);
      return `# File: ${name}\n\nIt came with a message of another conversation. Ask an agent there, with \`tell_thread\`, or the person, for it.`;
    }),
    file: Effect.fnUntraced(function* (id: string, call: Asker) {
      const file = parseFileId(id);
      if (file === undefined) {
        return yield* reach.gone;
      }
      const { projectId: of, place } = file;
      const isFolder = isFolderPath(file.path);
      const path = file.path.replace(/\/$/, "");
      yield* reach.project(of, call);
      if (place === null && isFolder) {
        const entries = (yield* entriesOf(of))
          .filter((entry) => entry.path.startsWith(file.path) && !entry.path.slice(file.path.length).includes("/"))
          .map((entry) => ({ name: entry.path.slice(file.path.length), kind: entry.kind }));
        return [
          `# Folder: ${path}`,
          of === projectId
            ? "It is among the files of this conversation, at `workspace`."
            : "It is among the files of another conversation. Ask an agent there, with `tell_thread`, or the person, for what is in them.",
          topOf(entries),
        ].join("\n\n");
      }
      if (place === null) {
        return of === projectId
          ? `# File: ${path}\n\nIt is among the files of this conversation: \`read\` it at \`workspace\`.`
          : `# File: ${path}\n\nIt is among the files of another conversation. Ask an agent there, with \`tell_thread\`, or the person, for it.`;
      }
      const repository =
        place._tag === "Repository"
          ? (yield* folders.list(of)).find((one) => one.id === place.repositoryId)
          : undefined;
      const environmentId = place._tag === "Environment" ? place.environmentId : repository?.environmentId;
      const environment = (yield* catalog.environments).find((one) => one.id === environmentId);
      if (environment === undefined) {
        return yield* reach.gone;
      }
      yield* reach.zones(environment.zones);
      const { environmentIds } = yield* projects.get(projectId);
      const isAttached = environmentIds.includes(environment.id);
      const whole = [repository?.path ?? "~", ...(path === "" ? [] : [path])].join("/");
      const where = `It is in the environment \`${environment.name}\`, `;
      if (!isFolder) {
        return `# File: ${whole}\n\n${where}${
          isAttached ? `which is attached: \`read\` it at \`${environment.name}\`.` : "which is not attached here."
        }`;
      }
      return [
        `# Folder: ${whole}`,
        `${where}${isAttached ? "which is attached." : "which is not attached here."}`,
        ...(isAttached
          ? [
              yield* placeFiles.folder(of, place, path).pipe(
                Effect.map(({ entries, isCut }) => topOf(entries, isCut)),
                Effect.catchTag(["NotFound", "FileUnreadable", "EnvironmentUnavailable"], ({ message }) =>
                  Effect.succeed(`It could not be looked into: ${message}`),
                ),
              ),
            ]
          : []),
      ].join("\n\n");
    }),
  };
});
