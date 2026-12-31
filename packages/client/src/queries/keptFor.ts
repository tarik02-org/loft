/**
 * Has what was read before stay until the next is here, but only of the same thing: `parts` are those that follow the
 * name in the key of the query.
 */
export const keptFor =
  (...parts: ReadonlyArray<string>) =>
  <Data>(before: Data | undefined, query: { readonly queryKey: ReadonlyArray<unknown> } | undefined) =>
    parts.every((part, index) => query?.queryKey[index + 1] === part) ? before : undefined;
