/** The row under an event, which is inside the tree's shadow. */
export function rowUnder(event: Event): string | undefined {
  for (const target of event.composedPath()) {
    const path = target instanceof HTMLElement ? target.dataset["itemPath"] : undefined;
    if (path !== undefined) {
      return path;
    }
  }
  return undefined;
}
