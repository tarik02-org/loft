import * as PosixPath from "@loft/utils/PosixPath";

import type { Checkout } from "../repositories/Repositories.ts";

/** What systems, programs and package managers keep for themselves, and what is thrown away. */
const OF_SYSTEMS = [
  "/tmp",
  "/private/tmp",
  "/nix",
  "/usr",
  "/etc",
  "/private/etc",
  "/var",
  "/private/var",
  "/opt",
  "/proc",
  "/sys",
  "/dev",
  "/run",
  "/bin",
  "/sbin",
  "/lib",
  "/boot",
  "/System",
  "/Library",
  "/Applications",
];

/** Below the home folder, wherever that is. */
const OF_HOME = [
  ".cache",
  ".local/lib",
  ".local/share/mise",
  ".local/share/pnpm",
  ".local/share/uv",
  ".local/state",
  ".npm",
  ".pnpm-store",
  ".yarn",
  ".bun",
  ".cargo",
  ".rustup",
  ".gradle",
  ".m2",
  ".nuget",
  ".gem",
  ".rbenv",
  ".pyenv",
  ".nvm",
  ".volta",
  "go/pkg",
  "Library",
  "AppData",
];

/** Folders of tools that are in the middle of others' work. */
const ANYWHERE = new Set([".git", "node_modules", ".pnpm-store", "__pycache__", ".venv"]);

/** Whether nobody's task is in a folder, so that it is neither offered nor added by an agent. Paths are full. */
export function isNoWork(path: string, home: string): boolean {
  const isWindows = /^[A-Za-z]:/.test(path);
  return (
    path === "/" ||
    (isWindows && /^[A-Za-z]:\/(?:$|Windows(?:\/|$)|Program Files|ProgramData(?:\/|$))/i.test(path)) ||
    path === home ||
    path.split("/").some((part) => ANYWHERE.has(part)) ||
    OF_HOME.some((folder) => PosixPath.isWithin(path, `${home}/${folder}`)) ||
    // Some have homes there, such as a service or a user in a container.
    (!PosixPath.isWithin(path, home) && OF_SYSTEMS.some((folder) => PosixPath.isWithin(path, folder)))
  );
}

/** Whether tools keep a folder for themselves. Nobody finds it by looking; who types its path does. */
export const isOfTools = (path: string, home: string): boolean =>
  ANYWHERE.has(PosixPath.name(path)) || OF_HOME.some((folder) => PosixPath.isWithin(path, `${home}/${folder}`));

/** A checkout to work in, and not one that all of the home folder is in, as some keep their settings. */
export const checkoutIn = (found: Checkout | undefined, home: string): Checkout | undefined =>
  found === undefined || PosixPath.isWithin(home, found.path) ? undefined : found;
