import * as LibraryFile from "@loft/utils/LibraryFile";
import * as PercentCode from "@loft/utils/PercentCode";
import * as Option from "effect/Option";
import type { Rolldown } from "vite-plus";

/**
 * What a build of `folder`, which is called `name` in Loft's repository, leaves for the traces of errors: a map beside
 * each file, which no browser hears of, with the places in the code and without the code. `traceNames.ts` in the server
 * reads them.
 */
export const mapsFor = (folder: string, name: string) => {
  const around = folder.endsWith(`/${name}`) ? folder.slice(0, -name.length) : undefined;
  return {
    // Keep a name in the map for the element picker when a function moves into its only use.
    minify: { compress: { keepNames: { function: true, class: false } } },
    sourcemapExcludeSources: true,
    sourcemapPathTransform: (source, map) => {
      const { pathname } = new URL(source, `file://${map}`);
      const path = Option.getOrElse(PercentCode.decode(pathname), () => pathname);
      return (
        LibraryFile.nameOf(path) ??
        (around !== undefined && path.startsWith(around)
          ? path.slice(around.length)
          : path.startsWith(`${folder}/`)
            ? `${name}${path.slice(folder.length)}`
            : source)
      );
    },
  } satisfies Rolldown.OutputOptions;
};
