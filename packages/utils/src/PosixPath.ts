// Paths with `/` between their parts, in the app and on the server alike, whatever system either is on.

/** An absolute path without `.`, `..` and slashes that say nothing. */
export const normalize = (path: string, from = "/"): string => {
  const parts: Array<string> = [];
  for (const part of `${path.startsWith("/") ? "" : from}/${path}`.split("/")) {
    if (part === "..") {
      parts.pop();
    } else if (part !== "" && part !== ".") {
      parts.push(part);
    }
  }
  return `/${parts.join("/")}`;
};

/** `~` at the start of a path is the home folder, on any system. */
export const expandHome = (path: string, home: string): string => path.replace(/^~(?=$|[/\\])/, () => home);

/** What a path names for who is in a folder, on any system. Where nobody knows the home folder, the path says which. */
export function resolve(folder: string, home: string, path: string): string {
  const isWindows = /^[A-Za-z]:/.test(home || path);
  const plain = (one: string) => {
    const whole = expandHome(one, home);
    return isWindows ? whole.replaceAll("\\", "/") : whole;
  };
  const asked = plain(path);
  const whole = /^(?:[A-Za-z]:)?\//.test(asked) ? asked : `${plain(folder)}/${asked}`;
  const drive = isWindows ? (/^[A-Za-z]:/.exec(whole)?.[0] ?? "") : "";
  return `${drive}${normalize(whole.slice(drive.length))}`;
}

/** The last part, also of a folder that is written with a slash at its end. */
export const name = (path: string): string => {
  const plain = path.replace(/\/+$/, "");
  return plain.slice(plain.lastIndexOf("/") + 1);
};

/** The folder that something is in, by its absolute path. */
export const parent = (path: string): string => path.slice(0, path.lastIndexOf("/")) || "/";

/** What is in a folder, by its path from there; the folder itself for an empty one. */
export const join = (folder: string, path: string): string =>
  path === "" ? folder : `${folder.replace(/\/$/, "")}/${path}`;

/** Whether something is a folder or in it. */
export const isWithin = (path: string, folder: string): boolean =>
  path === folder || path.startsWith(folder === "/" ? "/" : `${folder}/`);

/** Where a copy of a file goes, if only its folder was said. */
export const inFolder = (to: string, from: string): string => (to.endsWith("/") ? `${to}${name(from)}` : to);
