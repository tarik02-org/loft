import * as NodeServices from "@effect/platform-node/NodeServices";
import { slugsOf } from "@loft/client/files/markdownFiles";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type { ElementContent } from "hast";
import { toHtml } from "hast-util-to-html";
import type { Code, Heading, Image, Link, Root } from "mdast";
import { defaultHandlers, toHast } from "mdast-util-to-hast";
import type { Handler } from "mdast-util-to-hast";
import { toString } from "mdast-util-to-string";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import type { Plugin } from "vite-plus";

import { makeDiagrams } from "./diagrams.ts";

/** The documents that are taken. Of what else is in `docs/`, the files that these name come along. */
const DOCUMENTS = ["CONTEXT.md", "docs/**/*.md"];

export const STYLE = "style.css";
const ICON = "icon.svg";

export class DocsBroken extends Schema.TaggedError<DocsBroken>()("DocsBroken", { wrong: Schema.Array(Schema.String) }) {
  override get message(): string {
    return `The documentation has links that lead nowhere, HTML, or diagrams that can't be drawn:\n${this.wrong.join("\n")}`;
  }
}

const parser = unified().use(remarkParse).use(remarkGfm);

/** What a file of the repository is called here. */
const nameOf = (file: string): string =>
  file === "docs/README.md" ? "index.md" : file.replace(/^docs\//, "").toLowerCase();
const asPage = (name: string): string => name.replace(/\.md$/, ".html");
/** A wide one scrolls in itself. */
const table: Handler = (state, node) => ({
  type: "element",
  tagName: "div",
  properties: { className: ["prose-table"] },
  children: [defaultHandlers.table(state, node)].flat(),
});

interface Diagram {
  /** The name of its file, beside the page. */
  readonly file: string;
  readonly width: number;
  readonly height: number;
  readonly says: string;
}

/** In the place of the source of a diagram is its picture, and that under it. */
const codeWith =
  (diagrams: ReadonlyMap<Code, Diagram>): Handler =>
  (state, node: Code) => {
    const source = [defaultHandlers.code(state, node)].flat();
    const diagram = diagrams.get(node);
    if (diagram === undefined) {
      return source;
    }
    const { file, width, height, says } = diagram;
    const summary: ElementContent = {
      type: "element",
      tagName: "summary",
      properties: {},
      children: [{ type: "text", value: "Source" }],
    };
    return [
      {
        type: "element",
        tagName: "div",
        properties: { className: ["diagram"] },
        children: [
          { type: "element", tagName: "img", properties: { src: file, alt: says, width, height }, children: [] },
        ],
      },
      { type: "element", tagName: "details", properties: {}, children: [summary, ...source] },
    ];
  };

/** `top` leads from the page to the folder of all. */
const pageOf = (title: string, tree: Root, top: string, diagrams: ReadonlyMap<Code, Diagram>): string =>
  [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light dark">',
    toHtml({
      type: "element",
      tagName: "title",
      properties: {},
      children: [{ type: "text", value: `${title} · Loft` }],
    }),
    `<link rel="icon" href="${top}${ICON}" type="image/svg+xml">`,
    `<link rel="stylesheet" href="${top}${STYLE}">`,
    `<link rel="stylesheet" href="${top}../docs.css">`,
    "</head>",
    "<body>",
    `<header><nav><a href="${top}index.html">All pages</a><a class="open-loft" href="${top}../">Open Loft</a></nav></header>`,
    `<main class="prose">${toHtml(toHast(tree, { handlers: { table, code: codeWith(diagrams) } }))}</main>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");

interface Document {
  readonly file: string;
  readonly text: string;
  readonly tree: Root;
  readonly headings: ReadonlyArray<Heading>;
  readonly anchors: ReadonlyArray<string>;
}

const read = (file: string, text: string): Document => {
  const tree = parser.parse(text);
  const headings: Array<Heading> = [];
  visit(tree, "heading", (heading) => void headings.push(heading));
  return { file, text, tree, headings, anchors: slugsOf(headings.map((heading) => toString(heading))) };
};

/** Where a link leads in each form; nothing for one to what only the repository has, of which the words stay. */
type Target = { readonly html: string; readonly markdown: string } | undefined;

/** The place where a link begins, and those where its words end and it ends. */
function placesOf(link: Image | Link) {
  const words = link.type === "link" ? link.children : [];
  const [from = 0, to = 0] = [link.position?.start.offset, link.position?.end.offset];
  const [begin = from, end = from] = [words[0]?.position?.start.offset, words.at(-1)?.position?.end.offset];
  return { from, begin, end, to };
}
/** Where its address stands, and -1 where that is not written as it is read. */
const addressIn = (text: string, link: Image | Link): number => {
  const { from, end, to } = placesOf(link);
  if (link.type === "image") {
    // Its words may have links in them, which nothing says the places of.
    const at = text.slice(from, to).lastIndexOf(`](${link.url}`);
    return at === -1 ? -1 : from + at + "](".length;
  }
  const at = text.indexOf("](", end) + "](".length;
  return text.slice(at, to).startsWith(link.url) ? at : -1;
};

/** The text with other addresses in its links, and all else as it was written. */
function withTargets(text: string, targets: ReadonlyMap<Image | Link, Target>): string {
  const edits = [...targets].flatMap(([link, target]) => {
    const { url } = link;
    if (target?.markdown === url) {
      return [];
    }
    const { from, begin, end, to } = placesOf(link);
    const at = addressIn(text, link);
    return target === undefined
      ? [
          { from, to: begin, by: "" },
          { from: end, to, by: "" },
        ]
      : [{ from: at, to: at + url.length, by: target.markdown }];
  });
  return edits
    .toSorted((one, other) => other.from - one.from)
    .reduce((made, { from, to, by }) => made.slice(0, from) + by + made.slice(to), text);
}

function withTargetsInTree({ tree, headings, anchors }: Document, targets: ReadonlyMap<Image | Link, Target>): Root {
  headings.forEach((heading, n) => {
    heading.data = { hProperties: { id: anchors[n] } };
  });
  visit(tree, ["image", "link"], (node, index, parent) => {
    // SAFETY: these are the two that it stops at.
    const link = node as Image | Link;
    const target = targets.get(link);
    if (target === undefined && link.type === "link" && index !== undefined) {
      parent?.children.splice(index, 1, ...link.children);
      return index;
    }
    link.url = target?.html ?? link.url;
    return undefined;
  });
  return tree;
}

/**
 * The documentation of the repository in that folder, by the names of its files: each document as a page and as Markdown,
 * whose links lead to each other wherever all of it lies, and the files that these name.
 */
export const docsIn = Effect.fn("docsIn")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const files = (yield* fs.glob(DOCUMENTS, { root })).map((file) => file.replaceAll(path.sep, "/")).toSorted();
  const documents = new Map(
    yield* Effect.forEach(files, (file) =>
      Effect.map(fs.readFileString(path.join(root, file)), (text) => [file, read(file, text)] as const),
    ),
  );
  const made = new Map<string, string | Uint8Array>();
  const wrong: Array<string> = [];
  const draw = yield* makeDiagrams();

  const targetOf = Effect.fnUntraced(function* (from: string, link: Image | Link) {
    const { type, url } = link;
    const { protocol, pathname, hash } = new URL(url, `file:///${from}`);
    if (protocol !== "file:") {
      return { html: url, markdown: url };
    }
    if (addressIn(documents.get(from)?.text ?? "", link) === -1) {
      wrong.push(`${from}: ${url}`);
      return undefined;
    }
    const file = pathname.slice(1);
    const [name, document] = [nameOf(file), documents.get(file)];
    const address = path.relative(path.dirname(nameOf(from)), name).replaceAll(path.sep, "/");
    const isFile = yield* fs.stat(path.join(root, file)).pipe(
      Effect.map((found) => found.type === "File"),
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(false)),
    );
    if (document === undefined && isFile) {
      if (file.startsWith("docs/")) {
        made.set(name, yield* fs.readFile(path.join(root, file)));
        return { html: address, markdown: address };
      }
      if (type === "link") {
        return undefined;
      }
    }
    if (document === undefined || (hash !== "" && !document.anchors.includes(hash.slice(1)))) {
      wrong.push(`${from}: ${url}`);
      return undefined;
    }
    return file === from
      ? { html: hash, markdown: hash }
      : { html: `${asPage(address)}${hash}`, markdown: `${address}${hash}` };
  });

  for (const document of documents.values()) {
    const { file, text, tree, headings } = document;
    const links: Array<Image | Link> = [];
    const codes: Array<Code> = [];
    visit(tree, "code", (node) => {
      if (node.lang === "mermaid") {
        codes.push(node);
      }
    });
    visit(tree, ["image", "link", "definition", "html"], (node) => {
      if (node.type === "image" || node.type === "link") {
        links.push(node);
      } else {
        // The one would keep its address, and the other would be missing from the page.
        wrong.push(`${file}: ${text.slice(node.position?.start.offset, node.position?.end.offset)}`);
      }
    });
    const targets = new Map(
      yield* Effect.forEach(links, (link) => Effect.map(targetOf(file, link), (target) => [link, target] as const)),
    );
    const name = nameOf(file);
    const title = headings[0] === undefined ? name : toString(headings[0]);
    made.set(name, withTargets(text, targets));
    const top = "../".repeat(name.split("/").length - 1);
    const diagrams = new Map<Code, Diagram>();
    for (const code of codes) {
      yield* draw(code.value).pipe(
        Effect.map(({ svg, ...picture }) => {
          const drawn = name.replace(/\.md$/, `-diagram-${diagrams.size + 1}.svg`);
          made.set(drawn, svg);
          diagrams.set(code, { ...picture, file: path.basename(drawn) });
        }),
        Effect.catchTag("NoDiagram", ({ message }) => Effect.sync(() => wrong.push(`${file}: ${message}`))),
      );
    }
    made.set(asPage(name), pageOf(title, withTargetsInTree(document, targets), top, diagrams));
  }
  return wrong.length === 0 ? made : yield* new DocsBroken({ wrong });
});

/** That of this repository, with its icon. Only its style sheet is made apart. */
export const docsOfLoft = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const made = yield* docsIn(yield* path.fromFileUrl(new URL("../../..", import.meta.url)));
  return made.set(ICON, yield* fs.readFile(yield* path.fromFileUrl(new URL(ICON, import.meta.url))));
}).pipe(Effect.provide(NodeServices.layer));

/** Puts them into the build. */
export const pages = (): Plugin => ({
  name: "loft:docs-pages",
  generateBundle() {
    return docsOfLoft.pipe(
      Effect.map((made) => {
        for (const [fileName, source] of made) {
          this.emitFile({ type: "asset", fileName, source });
        }
      }),
      Effect.runPromise,
    );
  },
});
