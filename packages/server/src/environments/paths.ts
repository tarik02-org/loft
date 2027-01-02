import * as PosixPath from "@loft/utils/PosixPath";

/** Whether a path says by itself where it begins: at the top, or in the home folder. */
export const isFull = (path: string): boolean => /^(?:[/\\~]|[A-Za-z]:)/.test(path);
/** The same path for who is not in that folder. */
export const meantFrom = (folder: string, path: string): string => (isFull(path) ? path : PosixPath.join(folder, path));

/** Where something begins to run. By `~` alone it is at home there, and by a path of `~` in a folder of the person. */
export const beginsIn = (folder: string, { home, personHome }: Record<"home" | "personHome", string>): string =>
  folder === "~" ? home : meantFrom(home, PosixPath.expandHome(folder, personHome));

/** Whether a path from a folder may name something outside of it, on any system. */
export const leadsOut = (path: string): boolean => /^(?:[/\\]|[A-Za-z]:)|(?:^|[/\\])\.\.(?:[/\\]|$)/.test(path);

/** A sandbox keeps its programs outside of caches, which agents clear to make room. */
export const sandboxPrograms = (home: string) => `${home}/.local/share/loft`;
