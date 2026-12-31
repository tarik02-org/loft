const decoder = new TextDecoder("utf-8", { fatal: true });

/** The text of a file, or nothing for one that is not text. */
export const of = (bytes: Uint8Array | ArrayBuffer): string | undefined => {
  try {
    const text = decoder.decode(bytes);
    return text.includes("\0") ? undefined : text;
  } catch {
    return undefined;
  }
};

/** What is in the place of bytes that are no letters, and what no text has. Colors of a terminal begin with an escape. */
// oxlint-disable-next-line no-control-regex -- They are what is looked for.
const STRANGE = /[\uFFFD\u0000-\u0008\u000E-\u001A\u001C-\u001F]/g;
/** It is told by the beginning. */
const LOOKED_AT = 8192;

/** Whether something was taken for text that is none, such as a picture. A few strange letters are in many texts. */
export const isGarbled = (text: string): boolean => {
  const part = text.slice(0, LOOKED_AT);
  return (part.match(STRANGE)?.length ?? 0) > Math.max(8, part.length / 10);
};
