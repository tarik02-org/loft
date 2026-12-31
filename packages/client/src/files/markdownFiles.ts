import type { FileAddress } from "@loft/domain/FilePlace";
import { IMAGE_TYPES } from "@loft/domain/Attachment";
import type { NamedFile } from "@loft/utils/fileNames";
import * as PosixPath from "@loft/utils/PosixPath";

import type { Place } from "#/files/filePlaces.ts";

const endingOf = (path: string): string => /\.(?<ending>[^./]+)$/.exec(path)?.groups?.["ending"]?.toLowerCase() ?? "";

const MARKDOWN = new Set(["md", "mdx", "markdown"]);
export const isMarkdown = (path: string): boolean => MARKDOWN.has(endingOf(path));

/** Whether it is a picture that is written as a text. */
export const isDrawing = (path: string): boolean => endingOf(path) === "svg";

/** Whether its name says that it is a picture that can be shown. */
export const isPicture = (path: string): boolean => IMAGE_TYPES.has(endingOf(path));

/** The place that a file is in, as far as a path in its text goes by it. */
type Around = Pick<Place, "at" | "folder" | "environment">;

/**
 * What a path in the text of a file names: from the folder of that file, or with a slash before it from the top of its
 * place. Nothing where that would lead out of the place.
 */
export function pathFrom(path: string, { at, folder }: Around, name: string): string | undefined {
  const isWhole = name.startsWith("/");
  // Agents write whole paths too, and in a home folder a path from the top is one.
  const isInside = isWhole && at !== null && PosixPath.isWithin(name, folder);
  if (isWhole && !isInside && at?._tag === "Environment") {
    return undefined;
  }
  const parts = isWhole ? [] : path.split("/").filter(Boolean).slice(0, -1);
  for (const part of (isInside ? name.slice(folder.length) : name).split("/")) {
    if (part === "..") {
      if (parts.pop() === undefined) {
        return undefined;
      }
    } else if (part !== "" && part !== ".") {
      parts.push(part);
    }
  }
  return parts.length === 0 ? undefined : `${at === null ? "/" : ""}${parts.join("/")}`;
}

/** What the project calls where it keeps files itself. */
const SERVER = "workspace";

/** Where names in a text are from, for who looks for such a file. */
export const toldFrom = (path: string, { at, folder, environment }: Around): Pick<NamedFile, "at" | "from"> => {
  const inside = path.split("/").slice(0, -1).join("/");
  const name = at === null ? SERVER : environment;
  return {
    ...(name === undefined ? {} : { at: name }),
    from: at === null ? inside || "/" : PosixPath.join(folder, inside),
  };
};

/** The file that a link in a text leads to, by its whole path. What leads out of the place is left as it is written. */
export function linkedFrom({ path }: FileAddress, place: Around, file: NamedFile): NamedFile {
  const inside = pathFrom(path, place, file.name);
  const { from: _from, ...told } = toldFrom(path, place);
  return {
    ...file,
    ...told,
    name: inside === undefined ? file.name : place.at === null ? inside : PosixPath.join(place.folder, inside),
  };
}

/** What GitHub calls a heading in an address, for each of all that a text has, in their order. */
export function slugsOf(headings: ReadonlyArray<string>): ReadonlyArray<string> {
  const taken = new Map<string, number>();
  return headings.map((heading) => {
    const plain = heading
      .trim()
      .toLowerCase()
      .replaceAll(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
      .replaceAll(" ", "-");
    let slug = plain;
    for (let count = taken.get(plain) ?? 0; taken.has(slug);) {
      count += 1;
      taken.set(plain, count);
      slug = `${plain}-${count}`;
    }
    taken.set(slug, 0);
    return slug;
  });
}
