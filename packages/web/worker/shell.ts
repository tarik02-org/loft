/** What the worker of one version knows of it. */
export interface Shell {
  readonly version: string;
}

/**
 * What a page says to it: that it is there, that the server gives another page by now, and later what else it has loaded,
 * by the paths; or it asks whether this worker shows notifications.
 */
export type Said = "here" | "other page" | "push?" | { readonly parts: ReadonlyArray<string> };
