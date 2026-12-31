/** How a text calls somebody. */
export const mentionOf = ({ id }: { readonly id: string }): string => `<@${id}>`;
/** Whom a text calls so. */
export const calledIn = (text: string): ReadonlyArray<string> =>
  Array.from(text.matchAll(/<@([A-Z0-9]+)>/g), ([, id = ""]) => id);
