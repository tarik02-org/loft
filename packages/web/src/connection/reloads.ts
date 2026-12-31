// Which versions of the page this tab was loaded again for. `page/firstFiles.ts` counts too, before anything of the app is
// there: nothing else comes with it.

/** Where the tab has them. */
export const KEPT_AS = "loft/reloads";
/** And the file without which the page could not begin, until one that does has told the server. */
export const MISSING = "loft/missing";

export interface Reload {
  readonly version: string;
  readonly at: number;
}

/**
 * The script that a page of the app begins with. Its name has a hash, so it stands for the version. Something else may have
 * answered, such as the sign-in page of a proxy, and in development there is no such script.
 */
export const entryOf = (page: Document): string | undefined => {
  const entry = page.querySelector("script[type=module]")?.getAttribute("src");
  return entry?.startsWith("/assets/") === true ? entry : undefined;
};
