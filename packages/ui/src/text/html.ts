import type { Nodes, Root } from "hast";
import { raw } from "hast-util-raw";
import type { Options } from "hast-util-raw";
import { sanitize } from "hast-util-sanitize";
import type { Schema } from "hast-util-sanitize";

// HTML in the text of a file, as GitHub shows it in a README. Only what is named here is let through, and none of it can
// run, look like a part of the app, send something, or load anything but pictures. Addresses go through `Markdown`
// after this, by the same rules as those of links and pictures in Markdown.

/** A number of pixels, or a part of the room there is. */
const LENGTH = /^\d{1,4}(?:\.\d+)?(?:px|%)?$/;
const SIDES = ["left", "center", "right"];
type Allowed = NonNullable<Schema["attributes"]>[string];
const CELL: Allowed = [
  "colSpan",
  "rowSpan",
  ["width", LENGTH],
  ["align", ...SIDES],
  ["vAlign", "top", "middle", "bottom"],
];

const ALLOWED: Schema = {
  tagNames: [
    ..."a b blockquote br code dd del details div dl dt em h1 h2 h3 h4 h5 h6 hr i img input ins kbd li mark ol p".split(
      " ",
    ),
    ..."picture pre q rp rt ruby s samp section small source span strike strong sub summary sup table tbody td".split(
      " ",
    ),
    ..."tfoot th thead tr tt ul var".split(" "),
  ],
  // What is in others that are not allowed stays, as text. In these it was never meant to be read.
  strip: ["script", "style", "template", "title", "svg", "math", "noscript", "iframe", "object", "video", "audio"],
  attributes: {
    // What it names is for addresses in the text, and gets a prefix.
    "*": ["id", ["dir", "ltr", "rtl", "auto"]],
    a: ["href", "name", "title", "ariaLabel", "ariaDescribedBy", "dataFootnoteRef", "dataFootnoteBackref"],
    img: ["src", "alt", "title", ["width", LENGTH], ["height", LENGTH], ["align", ...SIDES, "top", "middle", "bottom"]],
    source: ["srcSet", ["media", /^[\w\s():.-]{1,100}$/]],
    div: [["align", ...SIDES]],
    p: [["align", ...SIDES]],
    h1: [["align", ...SIDES]],
    h2: [["align", ...SIDES]],
    h3: [["align", ...SIDES]],
    h4: [["align", ...SIDES]],
    h5: [["align", ...SIDES]],
    h6: [["align", ...SIDES]],
    br: [["clear", "all", "left", "right"]],
    details: ["open"],
    ol: ["start", ["className", "contains-task-list"]],
    ul: [["className", "contains-task-list"]],
    li: [["className", "task-list-item"]],
    section: ["dataFootnotes"],
    code: [["className", /^language-[^\s]+$/]],
    // Only the boxes of tasks, which nobody can press.
    input: [["type", "checkbox"], ["disabled", true], "checked"],
    td: CELL,
    th: [...CELL, ["scope", "row", "col"]],
  },
  required: { input: { type: "checkbox", disabled: true } },
  ancestors: Object.fromEntries(["tbody", "td", "tfoot", "th", "thead", "tr"].map((tag) => [tag, ["table"]])),
  protocols: { href: ["http", "https", "irc", "ircs", "mailto", "xmpp", "loft"], src: ["http", "https"] },
  clobber: ["id", "name", "ariaDescribedBy"],
  clobberPrefix: "user-content-",
};

/** How something in the text is called on the page, where the app has names of its own. */
export const nameOnPage = (name: string): string => `${ALLOWED.clobberPrefix}${name}`;

const hasHtml = (node: Nodes): boolean => node.type === "raw" || ("children" in node && node.children.some(hasHtml));

/** Fields of forms are nothing here. The list would make the boxes of tasks of them, which it needs for those. */
function withoutFields<Node extends Nodes>(node: Node): Node {
  if ("children" in node) {
    node.children = node.children.filter(
      (child) => child.type !== "element" || child.tagName !== "input" || child.properties["type"] === "checkbox",
    );
    for (const child of node.children) {
      withoutFields(child);
    }
  }
  return node;
}

/** Puts the HTML of a text into its page, as far as it is allowed. Without any, all stays as it is. */
export function allowHtml() {
  // The file is for the lines that things are in.
  return (tree: Root, file: Options["file"]): Nodes =>
    hasHtml(tree) ? sanitize(withoutFields(raw(tree, { file })), ALLOWED) : tree;
}
