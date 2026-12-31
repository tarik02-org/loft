import type { HarnessFile } from "@loft/domain/Harness";

// Which file of a release is the program for a host, by the names that people give them.

/** In the place of the version, in the name of a file that each release has. */
const VERSION = "{version}";

/** A release as it calls itself, and without what stands before its number: `v2.4.1`, `2.4.1`. */
const versionsIn = (tag: string): ReadonlyArray<string> => [...new Set([tag, tag.replace(/^\D+/, "")])].filter(Boolean);

/** For people. */
export const versionOf = (tag: string): string => versionsIn(tag).at(-1) ?? tag;

/** A name without the version in it. One that has none is the same in each release. */
export const patternOf = (name: string, tag: string): string => {
  const version = versionsIn(tag).find((one) => name.includes(one));
  return version === undefined ? name : name.replaceAll(version, VERSION);
};

/** Whether a file of that release has this name. */
export const isNamedBy = (pattern: string, tag: string) => {
  const names = new Set(versionsIn(tag).map((version) => pattern.replaceAll(VERSION, version)));
  return (name: string): boolean => names.has(name);
};

const PACKED = /\.(?:tar\.gz|tgz|tar\.xz|txz|zip|gz)$/i;
/** With another ending it is no program for a host: a checksum, a package of a system, a text. */
const ENDING = /\.[a-z][a-z0-9_]*$/i;
const word = (words: string) => new RegExp(`(?:^|[^a-z])(?:${words})(?:[^a-z]|$)`, "i");
/** No host has it. */
const FOR_OTHERS = word("windows|win|win32|win64|source|src|android|freebsd|netbsd|openbsd");
const SYSTEMS = { linux: word("linux"), darwin: word("darwin|macos|mac|osx|apple") };
const MACHINES = {
  x64: /x86[_-]64|x64|amd64/i,
  arm64: /arm64|aarch64/i,
};
/** Of a processor that no host of Loft has. */
const OTHER_MACHINE = /i[36]86|x86(?![_-]64)|(?:^|[^a-z0-9])386|armv?[5-7]|armhf|ppc64|s390x|riscv|mips|loong/i;
const MUSL = word("musl|alpine");

export const canBeProgram = (name: string): boolean => {
  const base = name.replace(PACKED, "");
  return (PACKED.test(name) || !ENDING.test(name.replace(/\d+(?:\.\d+)+/g, ""))) && !FOR_OTHERS.test(base);
};

const namedIn = (all: Readonly<Record<string, RegExp>>, name: string) =>
  Object.entries(all).flatMap(([key, isIt]) => (isIt.test(name) ? [key] : []));

/** Those of a release that can be the program, and which one it is for a host such as `linux-x64-musl`. */
export const filesFor = (
  names: ReadonlyArray<string>,
  tag: string,
  platform: string | undefined,
): { readonly files: ReadonlyArray<HarnessFile>; readonly fitting: string | null } => {
  const some = names.filter(canBeProgram).toSorted();
  const [system = "", machine = "", libc] = (platform ?? "").split("-");
  /** The fewer the better; nothing if it does not run there. */
  const strangeness = (name: string): number | undefined => {
    const [systems, machines] = [namedIn(SYSTEMS, name), namedIn(MACHINES, name)];
    const isOther =
      (systems.length > 0 && !systems.includes(system)) ||
      (machines.length > 0 ? !machines.includes(machine) : OTHER_MACHINE.test(name));
    if (isOther) {
      return undefined;
    }
    const isMusl = MUSL.test(name);
    return (
      (systems.length === 0 ? 100 : 0) +
      (machines.length === 0 ? 100 : 0) +
      // One for musl has all in it and runs elsewhere too, but not the other way round.
      (libc === "musl" ? (isMusl ? 0 : 50) : isMusl ? 10 : 0) +
      name.length / 1000
    );
  };
  const [best] =
    platform === undefined
      ? []
      : some
          .flatMap((name) => {
            const count = strangeness(name);
            return count === undefined || (count >= 200 && some.length > 1) ? [] : [{ name, count }];
          })
          .toSorted((one, other) => one.count - other.count);
  return {
    files: some.map((name) => ({ name, file: patternOf(name, tag) })),
    fitting: best === undefined ? null : patternOf(best.name, tag),
  };
};
