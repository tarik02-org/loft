import * as Excerpt from "@loft/utils/Excerpt";

/** Something that a test waits for now. */
export interface OpenWait {
  readonly what: string;
  /** What was found when it was last looked, if there is anything to look at. */
  readonly seen: (() => unknown) | undefined;
  /** From where it was waited for. */
  readonly from: Error;
  readonly end: (error: Error) => void;
}

/** Of the test that runs. Without Effect, as each test file looks here once it is over. */
export const openWaits = new Set<OpenWait>();

const MOST = 1000;
const UNSHOWN = "something that cannot be shown";
/** What cannot be shown, such as a part of a page, keeps nobody from hearing what never came. */
const shown = (seen: () => unknown): string => {
  try {
    const value = seen();
    // oxlint-disable-next-line effecttsgo/global-json -- a circle has to throw here, and be told as what cannot be shown
    const text: unknown = JSON.stringify(value, (_key, one: unknown) => (typeof one === "bigint" ? `${one}` : one));
    return value === undefined ? "nothing" : typeof text === "string" ? Excerpt.start(text, MOST) : UNSHOWN;
  } catch {
    return UNSHOWN;
  }
};

/** Ends all waits of a test whose time is over, and answers with what it was that never came. */
export const endWaits = (): Error | undefined => {
  const all = [...openWaits];
  openWaits.clear();
  const [first] = all;
  if (first === undefined) {
    return undefined;
  }
  const lines = all.map(({ what, seen }) => `${what}${seen === undefined ? "" : `; last seen: ${shown(seen)}`}`);
  const error = first.from;
  // It is of interest who waited, and not how.
  error.stack = error.stack?.replaceAll(/^.*testing\/waiting\.ts.*\n/gm, "") ?? "";
  error.message = `Never came: ${lines.join("\nNever came: ")}`;
  for (const { end } of all) {
    end(error);
  }
  return error;
};
