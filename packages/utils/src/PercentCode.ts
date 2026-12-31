import * as Option from "effect/Option";

// Texts as addresses have them, with `%` before the code of whatever would mean something else there.

/** Half a character, which has no code, becomes the sign for one that cannot be shown. */
export const encode = (text: string): string => encodeURIComponent(text.toWellFormed());

/** The same without `!`, `'`, `(`, `)` and `*`, which mean something in headers and in Markdown. */
export const encodeStrict = (text: string): string =>
  encode(text).replaceAll(/[!'()*]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`);

/** Nothing for what is no such code, as somebody may have written it by hand. */
export const decode: (code: string) => Option.Option<string> = Option.liftThrowable(decodeURIComponent);
