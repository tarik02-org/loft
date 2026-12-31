/**
 * The hash of all requests that a page of the app makes, as the build has left it there: `build/fingerprint.ts`. There is
 * none in development, nor in what else may have answered, such as the sign-in page of a proxy.
 */
export const apiOf = (page: Document): string | undefined =>
  page.querySelector("meta[name=loft-api]")?.getAttribute("content") ?? undefined;
