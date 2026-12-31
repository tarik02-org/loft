/** What the last part of a path is called, on any system. */
export const nameIn = (path: string): string => path.split(/[/\\]/).findLast((part) => part !== "") ?? path;
