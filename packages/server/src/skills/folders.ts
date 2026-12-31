import { linesWithHidden } from "@loft/domain/hiddenText";
import { MANIFEST, MAX_SKILL_FILES, MAX_SKILL_SIZE } from "@loft/domain/Skill";
import type { FoundSkill, RepositoryFolders, SkillFile } from "@loft/domain/Skill";
import * as PosixPath from "@loft/utils/PosixPath";
import * as PlainText from "@loft/utils/PlainText";
import * as Effect from "effect/Effect";
import * as Digest from "effect/crypto/Digest";

import type { Entry, Tree } from "../git/Tree.ts";
import { readManifest } from "./manifest.ts";

export interface KeptFile extends SkillFile {
  readonly bytes: Uint8Array;
}

/** A file before anything is known of it. */
export type Content = Pick<KeptFile, "path" | "isExecutable" | "bytes">;

/** A skill with what is in its files. */
export interface Found extends FoundSkill {
  readonly files: ReadonlyArray<KeptFile>;
}

const PATH_LENGTH = 400;
const LINKS_FOLLOWED = 5;
const MEGABYTE = 1024 * 1024;
const GIT_LFS = "version https://git-lfs.github.com/spec/";

/** A path that stays in the folder and means the same on every machine. */
const isPlainPath = (path: string) =>
  path.length <= PATH_LENGTH &&
  // oxlint-disable-next-line no-control-regex -- no file should be called like that
  !/[\\\u0000-\u001F\u007F]/.test(path) &&
  path.split("/").every((part) => part !== "" && part !== "." && part !== "..");

const quoted = (path: string) => `“${path.toWellFormed()}”`;

const some = (names: ReadonlyArray<string | number>) =>
  names.length > 5 ? `${names.slice(0, 5).join(", ")} and ${names.length - 5} more` : names.join(", ");

const notesOn = ({ path, bytes }: Pick<KeptFile, "path" | "bytes">): ReadonlyArray<string> => {
  const text = PlainText.of(bytes);
  if (text === undefined) {
    return [];
  }
  const lines = linesWithHidden(text);
  return [
    ...(lines.length === 0
      ? []
      : [
          `${path} has hidden characters that agents read but you can't see: line${lines.length === 1 ? "" : "s"} ${some(lines)}`,
        ]),
    ...(text.startsWith(GIT_LFS) ? [`${path} is kept in Git LFS, so only a pointer to it is here`] : []),
  ];
};

/** All that is known of a skill by its files. `folder` names it in the place it is from. */
export const describe = Effect.fnUntraced(function* (
  folder: string,
  contents: ReadonlyArray<Content>,
  commit: string | null,
  problems: ReadonlyArray<string> = [],
) {
  const { digestHex } = yield* Digest.Digest;
  const files = yield* Effect.forEach(
    contents.toSorted((one, other) => (one.path < other.path ? -1 : 1)),
    ({ path, isExecutable, bytes }) =>
      Effect.map(digestHex(Digest.sha256, bytes), (digest): KeptFile => ({
        path,
        isExecutable,
        bytes,
        size: bytes.length,
        digest,
      })),
  );
  const lines = files.map(({ path, isExecutable, digest }) => `${digest} ${isExecutable ? "x" : "-"} ${path}\n`);
  const manifest = files.find(({ path }) => path === MANIFEST);
  const said =
    manifest === undefined
      ? undefined
      : readManifest(manifest.bytes, folder === "" ? "" : PosixPath.name(`/${folder}`));
  const found: Found = {
    folder,
    name: said?.name ?? "",
    description: said?.description ?? "",
    digest: yield* digestHex(Digest.sha256, new TextEncoder().encode(lines.join(""))),
    commit,
    files,
    problems: [
      ...problems,
      ...(said?.problems ?? (problems.length === 0 ? [`It has no file called ${MANIFEST}`] : [])),
    ],
    notes: [...(said?.notes ?? []), ...files.flatMap(notesOn)],
  };
  return found;
});

/** The folders that have a `SKILL.md`, also with its name in other letters. One within another belongs to that. */
export function skillFolders(entries: ReadonlyArray<Entry>, within: string): ReadonlyArray<string> {
  const folders = entries.flatMap(({ path }) => {
    const cut = path.lastIndexOf("/");
    return path.slice(cut + 1).toLowerCase() === MANIFEST.toLowerCase() &&
      (within === "" || path.startsWith(`${within}/`))
      ? [cut === -1 ? "" : path.slice(0, cut)]
      : [];
  });
  const outer: Array<string> = [];
  for (const folder of [...new Set(folders)].toSorted((one, other) => one.length - other.length)) {
    if (!outer.some((other) => other === "" || folder.startsWith(`${other}/`))) {
      outer.push(folder);
    }
  }
  return outer.toSorted();
}

const above = (folder: string): string => PosixPath.parent(`/${folder}`).slice(1);
const depthOf = (folder: string): number => (folder === "" ? 0 : folder.split("/").length);

/** The most that a person is shown to choose from. */
const MOST_FOLDERS = 5000;

/** The folders to look for skills in, each with how many there are. What is within a skill belongs to that. */
export function foldersOf(entries: ReadonlyArray<Entry>): RepositoryFolders {
  const all = new Set([""]);
  const skills = new Set<string>();
  for (const { path } of entries) {
    const parts = path.split("/");
    const name = parts.pop() ?? "";
    // From the innermost on, until one that is known, whose own are known too.
    for (let folder = parts.join("/"); !all.has(folder); folder = above(folder)) {
      all.add(folder);
    }
    if (name.toLowerCase() === MANIFEST.toLowerCase()) {
      skills.add(parts.join("/"));
    }
  }
  const counts = new Map<string, number>();
  // Of a folder all that are in it come first.
  for (const folder of [...all].toSorted((one, other) => other.length - one.length)) {
    const count = skills.has(folder) ? 1 : (counts.get(folder) ?? 0);
    counts.set(folder, count);
    if (folder !== "") {
      counts.set(above(folder), (counts.get(above(folder)) ?? 0) + count);
    }
  }
  const isWithinSkill = (folder: string): boolean =>
    folder !== "" && (skills.has(above(folder)) || isWithinSkill(above(folder)));
  const shown = [...counts]
    .map(([path, count]) => ({ path, skills: count }))
    .filter((folder) => folder.skills > 0 || !isWithinSkill(folder.path))
    .toSorted(
      (one, other) => Number(other.skills > 0) - Number(one.skills > 0) || depthOf(one.path) - depthOf(other.path),
    );
  return {
    folders: shown.slice(0, MOST_FOLDERS).toSorted((one, other) => (one.path < other.path ? -1 : 1)),
    isCut: shown.length > MOST_FOLDERS,
  };
}

/** Where a link leads within the skill; nothing for one that goes out of it, even if only on its way. */
function followed(link: string, target: string): string | undefined {
  const parts = link.split("/").slice(0, -1);
  if (target.startsWith("/")) {
    return undefined;
  }
  for (const part of target.split("/")) {
    if (part === "..") {
      if (parts.pop() === undefined) {
        return undefined;
      }
    } else if (part !== "" && part !== ".") {
      parts.push(part);
    }
  }
  return parts.join("/");
}

/** The file a link leads to, if it is one of the skill's own. */
function targetOf(
  link: string,
  entries: ReadonlyMap<string, Entry>,
  contents: ReadonlyMap<string, Uint8Array>,
): Entry | undefined {
  let path: string | undefined = link;
  for (let count = 0; path !== undefined && count <= LINKS_FOLLOWED; count += 1) {
    const entry = entries.get(path);
    if (entry?.kind !== "link") {
      return entry;
    }
    path = followed(path, new TextDecoder().decode(contents.get(entry.id)));
  }
  return undefined;
}

const tooLarge = `It's larger than ${MAX_SKILL_SIZE / MEGABYTE} MB`;

/** The skill in one folder: every rule it breaks is said, and nothing of it is read that is too large. */
const readSkill = Effect.fnUntraced(function* <E>(
  tree: Tree<E>,
  folder: string,
  sizes: ReadonlyMap<string, number>,
  commit: string | null,
) {
  const own = entriesIn(tree.entries, folder);
  const problems: Array<string> = [];
  const byPath = new Map<string, Entry>();
  for (const entry of own) {
    if (!isPlainPath(entry.path)) {
      problems.push(`The path ${quoted(entry.path)} isn't allowed in a skill`);
    } else if (entry.kind === "submodule") {
      problems.push(`${quoted(entry.path)} is a submodule, and its contents aren't fetched`);
    } else if (byPath.has(entry.path)) {
      problems.push(`${quoted(entry.path)} is there twice`);
    } else {
      byPath.set(entry.path, entry);
    }
  }
  for (const path of byPath.keys()) {
    if (path.split("/").some((_, index, parts) => index > 0 && byPath.has(parts.slice(0, index).join("/")))) {
      problems.push(`${quoted(path)} is in something that is a file too`);
    }
  }
  if (own.length > MAX_SKILL_FILES) {
    problems.push(`It has ${own.length} files, and ${MAX_SKILL_FILES} is the most`);
  }
  const all = [...byPath.values()];
  if (all.reduce((sum, { id }) => sum + (sizes.get(id) ?? 0), 0) > MAX_SKILL_SIZE) {
    problems.push(tooLarge);
  }
  if (problems.length > 0) {
    return yield* describe(folder, [], commit, problems);
  }
  const contents = yield* tree.read(all.map(({ id }) => id));
  const files = all.flatMap(({ path, kind, ...entry }) => {
    const file = kind === "link" ? targetOf(path, byPath, contents) : entry;
    const bytes = file === undefined ? undefined : contents.get(file.id);
    if (file === undefined || bytes === undefined) {
      problems.push(`${quoted(path)} is a link that doesn't point to a file in the skill`);
      return [];
    }
    return [{ path, isExecutable: file.isExecutable, bytes }];
  });
  // Many links to one large file make many files of it.
  if (files.reduce((sum, { bytes }) => sum + bytes.length, 0) > MAX_SKILL_SIZE) {
    return yield* describe(folder, [], commit, [tooLarge]);
  }
  return yield* describe(folder, files, commit, problems);
});

const entriesIn = (entries: ReadonlyArray<Entry>, folder: string): ReadonlyArray<Entry> =>
  folder === ""
    ? entries
    : entries
        .filter(({ path }) => path.startsWith(`${folder}/`))
        .map(({ path, kind, isExecutable, id }) => ({ path: path.slice(folder.length + 1), kind, isExecutable, id }));

/** Reads the skills in these folders. */
export const readSkills = Effect.fn("readSkills")(function* <E>(
  tree: Tree<E>,
  folders: ReadonlyArray<string>,
  commit: string | null,
) {
  const ids = folders.flatMap((folder) =>
    entriesIn(tree.entries, folder).flatMap(({ kind, id }) => (kind === "submodule" ? [] : [id])),
  );
  const sizes = yield* tree.measure([...new Set(ids)]);
  return yield* Effect.forEach(folders, (folder) => readSkill(tree, folder, sizes, commit));
});

/** The skill that these files make. */
export const readContents = Effect.fn("readContents")(function* (folder: string, contents: ReadonlyArray<Content>) {
  const byPath = new Map(contents.map(({ path, bytes }) => [path, bytes]));
  const tree: Tree<never> = {
    entries: contents.map(({ path, isExecutable }) => ({
      path: `${folder}/${path}`,
      kind: "file",
      isExecutable,
      id: path,
    })),
    measure: () => Effect.succeed(new Map(contents.map(({ path, bytes }) => [path, bytes.length]))),
    read: () => Effect.succeed(byPath),
  };
  const sizes = yield* tree.measure([]);
  return yield* readSkill(tree, folder, sizes, null);
});
