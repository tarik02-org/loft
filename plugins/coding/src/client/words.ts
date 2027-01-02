import type { CheckState, Checked, Feeling, ItemRef, Person, PullState, Status } from "../contract/Forge.ts";
import type { Verdict } from "./reviews.ts";

const PULL_WORDS: Readonly<Record<PullState, string>> = {
  open: "Open",
  draft: "Draft",
  closed: "Closed",
  merged: "Merged",
};
/** How something is, whether it is a pull request or an issue. Where it has a status, the project's own word is said. */
export const stateWord = ({ kind }: Pick<ItemRef, "kind">, state: PullState, status?: Status): string =>
  kind === "pull" ? PULL_WORDS[state] : (status?.name ?? (state === "open" ? "Open" : "Closed"));

export const CHECK_WORDS: Readonly<Record<CheckState, string>> = {
  pending: "Running",
  waiting: "Awaiting action",
  success: "Passed",
  failure: "Failed",
  cancelled: "Cancelled",
  skipped: "Skipped",
  neutral: "Neutral",
};

export const CHECKED_WORDS: Readonly<Record<Checked, string>> = {
  passing: "All checks have passed",
  failing: "Some checks were not successful",
  pending: "Some checks haven't completed yet",
};

export const VERDICT_WORDS: Readonly<Record<Verdict, string>> = {
  approved: "Approved",
  changesRequested: "Requested changes",
  commented: "Commented",
  asked: "Review requested",
};

export const loginOf = (person: Person | null) => person?.login ?? "ghost";

const attribute = (tag: string, name: string): string =>
  (new RegExp(`(?<![\\w-])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag)?.slice(1).join("") ?? "")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");

const LENGTH = /^\d{1,4}(?:%|px)?$/;
/** Markdown has no size for a picture, so it stands behind the address, where no host looks at it: `#width=220`. */
const sizeBehind = (tag: string): string => {
  const said = ["width", "height"].flatMap((name) => {
    const length = attribute(tag, name);
    return LENGTH.test(length) ? [`${name}=${length.replace("px", "").replace("%", "%25")}`] : [];
  });
  return said.length === 0 ? "" : `#${said.join("&")}`;
};
/** Reads that again. */
export function sizeIn(address: string): { readonly width?: string; readonly height?: string } {
  const [, width, height] = /#(?:width=(\d+(?:%25)?))?&?(?:height=(\d+(?:%25)?))?$/.exec(address) ?? [];
  return {
    ...(width === undefined ? {} : { width: width.replace("%25", "%") }),
    ...(height === undefined ? {} : { height: height.replace("%25", "%") }),
  };
}

/** Those pictures and videos in HTML that are of the host, as Markdown has them: GitHub writes most of its own so. */
const withPictures = (text: string, isOfHost: (address: string) => boolean): string =>
  text.replaceAll(/(?<!\\)<(img|video)\b[^>]*>(?:\s*<\/video>)?/gi, (tag: string, kind: string) => {
    const src = attribute(tag, "src");
    if (!isOfHost(src)) {
      return tag;
    }
    const alt = attribute(tag, "alt").replaceAll(/[[\]\\]/g, String.raw`\$&`);
    return kind.toLowerCase() === "video"
      ? `\n\n<${src}>\n\n`
      : `![${alt}](<${src.replace(/#.*$/, "")}${sizeBehind(tag)}>)`;
  });

const FENCED = /^[ \t>]*(`{3,}|~{3,})[^\n]*\n(?:[^\n]*\n)*?[ \t>]*\1[`~]*[ \t]*$/gm;
const FENCED_OR_COMMENT = new RegExp(String.raw`${FENCED.source}|(?<!\\)<!--[\s\S]*?-->`, "gm");

/** Changes a text, but for its blocks of code. */
function aroundCode(text: string, change: (words: string) => string): string {
  let made = "";
  let at = 0;
  for (const { 0: block, index } of text.matchAll(FENCED)) {
    made += change(text.slice(at, index)) + block;
    at = index + block.length;
  }
  return made + change(text.slice(at));
}

/**
 * What people and bots write has HTML in it, which is not drawn here: without its tags, it reads well enough. After a `\\`
 * it is text, and in a block of code. Only pictures that `isOfHost` knows stay.
 */
export const readable = (text: string, isOfHost: (address: string) => boolean = () => false) =>
  aroundCode(
    text.replaceAll(FENCED_OR_COMMENT, (one) => (one.startsWith("<!--") ? "" : one)),
    (words) =>
      withPictures(words, isOfHost).replaceAll(
        /(^|\s)?(?<!\\)<\/?(?:a|b|br|details|div|em|h\d|hr|i|img|kbd|p|picture|source|span|strong|sub|summary|sup|u)\b[^>]*>( ?)/gi,
        // One space is left between words, and none at the start of a line.
        (_tag, before: string | undefined, after: string) => before ?? after,
      ),
  ).trim();
export const isEmpty = (text: string, isOfHost?: (address: string) => boolean): boolean =>
  readable(text, isOfHost) === "";

export const FEELINGS: Readonly<Record<Feeling, { readonly sign: string; readonly name: string }>> = {
  up: { sign: "👍", name: "Thumbs up" },
  down: { sign: "👎", name: "Thumbs down" },
  laugh: { sign: "😄", name: "Laugh" },
  hooray: { sign: "🎉", name: "Hooray" },
  confused: { sign: "😕", name: "Confused" },
  heart: { sign: "❤️", name: "Heart" },
  rocket: { sign: "🚀", name: "Rocket" },
  eyes: { sign: "👀", name: "Eyes" },
};
