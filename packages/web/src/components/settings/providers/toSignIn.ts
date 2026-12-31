/** What a program that signs somebody in has printed for the browser. */
export interface ToSignIn {
  readonly address: string | undefined;
  /** What is typed at that address: `WDJB-MJHT`. */
  readonly code: string | undefined;
}

const ADDRESSES = /https:\/\/[^\s"'<>]+[^\s"'<>.,:;)\]]/g;
const CODE = /(?<![\w-])[A-Z0-9]{4}-[A-Z0-9]{4,5}(?![\w-])/;

/** The last of each, as a program that is asked for another one prints that below. */
export const toSignIn = (lines: ReadonlyArray<string>): ToSignIn => ({
  address: lines.flatMap((line) => line.match(ADDRESSES) ?? []).at(-1),
  code: lines.flatMap((line) => CODE.exec(line.replace(ADDRESSES, ""))?.[0] ?? []).at(-1),
});
