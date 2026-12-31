import * as LibraryFile from "@loft/utils/LibraryFile";
import * as PercentCode from "@loft/utils/PercentCode";
import * as Option from "effect/Option";

/** The folder of the repository, or of the bundle, whose files of the server are all in `server`. */
const LOFT = new URL(import.meta.url.endsWith(".ts") ? "../../../../" : "../", import.meta.url).href;

/** A line of a trace: `at open (file:///…/main.ts:113:12)`. It ends with a brace where what caused the error follows. */
const LINE = /^([ \t]+at (?:.* \()?(?:async )?)((?:file:\/\/)?\/.*)(:\d+:\d+)(\)?(?: \{)?)$/gm;

/**
 * Says of each line of a trace where that is in Loft, wherever that is on this machine: `packages/server/src/main.ts:113:12`,
 * in a bundle `server/server.mjs:1204:11`, and `effect/rpc/RpcServer` in a library. Any other file stays as it is.
 */
export const shortPlaces = (trace: string, loft = LOFT): string =>
  trace.replace(LINE, (whole, before: string, file: string, position: string, after: string) => {
    const library = LibraryFile.nameOf(file);
    if (library !== undefined) {
      return `${before}${library}${after}`;
    }
    const { pathname } = new URL(loft);
    const root = file.startsWith("file:") ? loft : Option.getOrElse(PercentCode.decode(pathname), () => pathname);
    return file.startsWith(root) ? `${before}${file.slice(root.length)}${position}${after}` : whole;
  });
