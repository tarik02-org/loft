import { isGiven } from "@loft/domain/Computer";
import type { ComputerRules, FolderAccess } from "@loft/domain/Computer";

// What a person may put where, by the rules of Loft Link (`crates/cli/src/link/config.rs`), which has the last word as it
// is saved. Here it is said at once, while something is dragged.

type Folders = ComputerRules["folders"];
type Folder = Folders[number];

export const GROUPS = [
  ["write", "Read and write"],
  ["read", "Read only"],
  ["none", "No access"],
] as const satisfies ReadonlyArray<readonly [FolderAccess, string]>;

/** With `~` for the home folder. */
export const shortPath = (path: string, home: string): string =>
  path === home || /^[\\/]/.test(path.startsWith(home) ? path.slice(home.length) : "")
    ? `~${path.slice(home.length)}`
    : path;

const isWithin = (path: string, folder: string) =>
  path !== folder && isGiven({ folders: [{ path: folder, access: "read" }] }, path);
/** The narrowest folder that something is in. */
const around = (folders: Folders, path: string): Folder | undefined =>
  folders.filter((one) => isWithin(path, one.path)).toSorted((one, other) => other.path.length - one.path.length)[0];

/** By path, and without what was closed in a folder that is not read any more: nobody sees that anyway. */
const tidied = (folders: Folders): Folders =>
  folders
    .filter(({ path, access }) => access !== "none" || around(folders, path)?.access === "read")
    .toSorted((one, other) => (one.path < other.path ? -1 : 1));

export const withoutFolder = (folders: Folders, path: string): Folders =>
  tidied(folders.filter((one) => one.path !== path));

/** The folders with this one put into a group, or why it cannot be there. */
export type Put = { readonly folders: Folders; readonly why?: never } | { readonly why: string };

export function put(folders: Folders, { path, access }: Folder, home: string): Put {
  const others = folders.filter((one) => one.path !== path);
  const wider = around(others, path);
  if (access === "write" && path === home) {
    return { why: "Agents can only read your home folder" };
  }
  if (wider?.access === "write") {
    const name = shortPath(wider.path, home);
    return {
      why:
        access === "none"
          ? `Agents can write in ${name}, so they could move it`
          : `Agents can already write in ${name}`,
    };
  }
  if (access === "none" && wider?.access !== "read") {
    return { why: "It isn't in a folder that agents can read" };
  }
  const within = others.filter((one) => isWithin(one.path, path));
  const closed = within.find((one) => one.access === "none");
  if (access === "write" && closed !== undefined) {
    return { why: `Agents have no access to ${shortPath(closed.path, home)} in it` };
  }
  // Where they write, nothing narrower says anything.
  const left = access === "write" ? others.filter((one) => !within.includes(one)) : others;
  return { folders: tidied([...left, { path, access }]) };
}

/** The same with what a person has chosen for a group, the first, and with what is closed in it unless they have said so. */
export function putChosen(folders: Folders, [chosen, ...closed]: Folders, access: FolderAccess, home: string): Put {
  if (chosen === undefined) {
    return { folders };
  }
  const done = put(folders, { path: chosen.path, access }, home);
  return done.why === undefined
    ? {
        folders: tidied([
          ...done.folders,
          ...closed.filter(({ path }) => !done.folders.some((one) => one.path === path)),
        ]),
      }
    : done;
}
