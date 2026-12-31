import type { Entry } from "./Tree.ts";

// What `git` prints and reads, as Loft has it.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Sizes of blobs, as `cat-file --batch-check` lists them. */
export const sizesIn = (listing: Uint8Array): ReadonlyMap<string, number> =>
  new Map(
    decoder
      .decode(listing)
      .split("\n")
      .flatMap((line) => {
        const { id, size } = /^(?<id>[0-9a-f]+) blob (?<size>\d+)$/.exec(line)?.groups ?? {};
        return id === undefined ? [] : [[id, Number(size)] as const];
      }),
  );

/** Blobs, as `cat-file --batch` writes them one after another. */
export function blobsIn(all: Uint8Array): ReadonlyMap<string, Uint8Array> {
  const blobs = new Map<string, Uint8Array>();
  let at = 0;
  while (at < all.length) {
    const from = all.indexOf("\n".charCodeAt(0), at) + 1;
    const { id, size } =
      /^(?<id>[0-9a-f]+) \w+ (?<size>\d+)$/.exec(decoder.decode(all.subarray(at, from - 1)))?.groups ?? {};
    if (id === undefined) {
      return blobs;
    }
    const to = from + Number(size);
    blobs.set(id, all.slice(from, to));
    at = to + 1;
  }
  return blobs;
}

const SUBMODULE = "160000";
const LINK = "120000";
const PROGRAM = "100755";

/** The files of a commit, as `ls-tree -z` lists them. */
export const entriesIn = (listing: Uint8Array): ReadonlyArray<Entry> =>
  decoder
    .decode(listing)
    .split("\0")
    .flatMap((line) => {
      const { mode, id, path } = /^(?<mode>\d+) \w+ (?<id>[0-9a-f]+)\t(?<path>.*)$/s.exec(line)?.groups ?? {};
      return id === undefined || path === undefined
        ? []
        : [
            {
              path,
              id,
              kind: mode === SUBMODULE ? "submodule" : mode === LINK ? "link" : "file",
              isExecutable: mode === PROGRAM,
            } satisfies Entry,
          ];
    });

/** The commits of branches and tags by their full names, as `ls-remote` lists them. */
export const refsIn = (listing: Uint8Array): ReadonlyMap<string, string> =>
  new Map(
    decoder
      .decode(listing)
      .split("\n")
      .flatMap((line) => {
        const { id, name } = /^(?<id>[0-9a-f]+)\t(?<name>.+)$/.exec(line)?.groups ?? {};
        return id === undefined || name === undefined ? [] : [[name, id] as const];
      }),
  );

/** The main branch by its full name, as `ls-remote --symref` lists it before the commits. */
export const mainIn = (listing: Uint8Array): string | undefined =>
  /^ref: (?<name>\S+)\tHEAD$/m.exec(decoder.decode(listing))?.groups?.["name"];

/** A tag can be a thing of its own, and this names the commit it points to. */
export const pointed = (name: string) => `${name}^{}`;

export const lines = (ids: ReadonlyArray<string>) => encoder.encode(ids.map((id) => `${id}\n`).join(""));
