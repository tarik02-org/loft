import type { Attachment, AttachmentId, FileLink } from "@loft/domain/Attachment";
import { ATTACHMENTS } from "@loft/domain/WorkspaceFile";

import type { KeptAttachment } from "./Attachments.ts";

/** Images that nobody put there, with a folder for each day: an agent sees dozens of screenshots. */
const SEEN = `${ATTACHMENTS}/seen`;

type Named = Pick<KeptAttachment, "name" | "seenOn">;

/**
 * Where a project's attachments are among its files, given in the order they came: `image.png`, then `image-2.png`.
 * One keeps its path, as none is removed or comes before those there are.
 */
export function attachmentPaths<A extends Named>(oldestFirst: ReadonlyArray<A>): Map<string, A> {
  const paths = new Map<string, A>();
  for (const attachment of oldestFirst) {
    const name = attachment.name.replaceAll(/[/\0]/g, "_").replace(/^\.{0,2}$/, "file");
    const dot = name.lastIndexOf(".");
    const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
    const folder = attachment.seenOn === null ? ATTACHMENTS : `${SEEN}/${attachment.seenOn}`;
    let path = `${folder}/${name}`;
    for (let count = 2; paths.has(path) || path === SEEN; count += 1) {
      path = `${folder}/${stem}-${count}${extension}`;
    }
    paths.set(path, attachment);
  }
  return paths;
}

/** The same by their IDs, given with the newest first. */
export const pathsById = (
  newestFirst: ReadonlyArray<Named & Pick<Attachment, "id">>,
): ReadonlyMap<AttachmentId, string> =>
  new Map([...attachmentPaths(newestFirst.toReversed())].map(([path, { id }]) => [id, path]));

/** Where agents find them, by their IDs. A link has a path here too, for when it becomes a copy. */
export const pathsOf = (
  newestFirst: ReadonlyArray<Named & Pick<Attachment, "id"> & { readonly link?: FileLink | null }>,
): ReadonlyMap<AttachmentId, string> =>
  new Map(
    [...attachmentPaths(newestFirst.toReversed())].map(([path, { id, link = null }]) => [
      id,
      link === null ? path : `${link.path} at ${link.environment}`,
    ]),
  );
