import * as FileSize from "@loft/utils/FileSize";

/** What Git has of a file whose bytes are in Git LFS. */
export interface LfsPointer {
  /** Its SHA-256. */
  readonly oid: string;
  /** In bytes. */
  readonly size: number;
}

/** Those of a file before and after a change, as far as it was there. */
export interface LfsPointers {
  readonly before?: LfsPointer;
  readonly now?: LfsPointer;
}

/** A pointer is no longer than this, in bytes. */
export const LONGEST = 1024;

const POINTER = /^version https:\/\/git-lfs\.github\.com\/spec\/v1\noid sha256:([0-9a-f]{64})\nsize (\d{1,15})\n?$/;

export const read = (text: string): LfsPointer | undefined => {
  const [, oid, size] = POINTER.exec(text) ?? [];
  return oid === undefined ? undefined : { oid, size: Number(size) };
};

/** Nothing unless all that a patch has is pointers: whatever else there is has to be seen. */
export const inPatch = (patch: string): LfsPointers | undefined => {
  const [, hunk, ...others] = `\n${patch}`.split(/\n@@ .*\n/);
  if (hunk === undefined || others.length > 0) {
    return undefined;
  }

  const lines = hunk.split("\n");
  const side = (sign: string) =>
    lines
      .filter((line) => line.startsWith(" ") || line.startsWith(sign))
      .map((line) => line.slice(1))
      .join("\n");
  const texts = { before: side("-"), now: side("+") };
  const before = read(texts.before);
  const now = read(texts.now);
  const isAll = (before !== undefined || texts.before === "") && (now !== undefined || texts.now === "");

  return !isAll || (before === undefined && now === undefined)
    ? undefined
    : { ...(before === undefined ? {} : { before }), ...(now === undefined ? {} : { now }) };
};

/** `Git LFS, 1.2 MB → 1.4 MB`. */
export const say = ({ before, now }: LfsPointers): string =>
  `Git LFS, ${[before, now].flatMap((one) => (one === undefined ? [] : [FileSize.say(one.size)])).join(" → ")}`;
