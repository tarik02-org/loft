import * as PosixPath from "@loft/utils/PosixPath";

/** Whether a path says by itself where it begins: at the top, or in the home folder. */
export const isFull = (path: string): boolean => /^(?:[/\\~]|[A-Za-z]:)/.test(path);
/** The same path for who is not in that folder. */
export const meantFrom = (folder: string, path: string): string => (isFull(path) ? path : PosixPath.join(folder, path));

/** Whether a path from a folder may name something outside of it, on any system. */
export const leadsOut = (path: string): boolean => /^(?:[/\\]|[A-Za-z]:)|(?:^|[/\\])\.\.(?:[/\\]|$)/.test(path);
