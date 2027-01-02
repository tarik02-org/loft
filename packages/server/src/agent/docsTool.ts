import * as Tool from "@loft/engine/Tool";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { snippetOf } from "../search/snippet.ts";
import { Site } from "../site/Site.ts";
import { OwnApp } from "../updates/OwnApp.ts";

const FIRST = "index";
const MOST_FOUND = 10;

/** What stands in a page from one heading to the next. */
interface Part {
  readonly page: string;
  readonly title: string;
  readonly heading: string;
  readonly text: string;
}

/** A line in a block of code is no heading, whatever it begins with. */
function partsOf(page: string, text: string): ReadonlyArray<Part> {
  const headings = [...text.matchAll(/^ *```[^]*?^ *```|^#+ (.*)$/gm)].filter(([, heading]) => heading !== undefined);
  const title = headings[0]?.[1] ?? page;
  return headings.map(({ 1: heading = "", index }, n) => ({
    page,
    title,
    heading,
    text: text.slice(index, headings[n + 1]?.index),
  }));
}

/** Those that have most of the words, of which one that few parts have counts for more. */
function foundIn(parts: ReadonlyArray<Part>, query: string): ReadonlyArray<string> {
  const folded = parts.map((part) => ({
    part,
    text: SearchWords.fold(part.text),
    names: SearchWords.fold(`${part.title} ${part.heading}`),
  }));
  const words = SearchWords.of(query)
    .map((word) => {
      const count = folded.filter(({ text }) => text.includes(word)).length;
      return { word, weight: Math.log(1 + parts.length / Math.max(count, 1)) };
    })
    .toSorted((one, other) => other.weight - one.weight);
  return folded
    .map(({ part, text, names }) => {
      const has = words.filter(({ word }) => text.includes(word));
      const score = has.reduce((sum, { word, weight }) => sum + (names.includes(word) ? 2 : 1) * weight, 0);
      return { part, score, word: has[0]?.word };
    })
    .filter(({ score }) => score > 0)
    .toSorted((one, other) => other.score - one.score)
    .slice(0, MOST_FOUND)
    .map(({ part: { page, title, heading, text }, word = "" }) => {
      const at = title === heading ? title : `${title} › ${heading}`;
      return `- ${page}, ${at}: ${snippetOf(text, [word]).text}`;
    });
}

/** Lets an agent read what `/docs` of this Loft shows, from its files. */
export const makeDocsTool = Effect.fn("makeDocsTool")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { home } = yield* Site;
  const app = yield* OwnApp;

  return Tool.own({
    name: "read_docs",
    rareFor: "the documentation of this Loft: before you say what Loft can do, or how",
    description:
      "Read the documentation of Loft, just as it is for the version that you run in: what Loft can do and how, for the person, for who runs the server, and for who writes plugins or changes Loft itself. Without arguments you get the list of all pages.",
    input: Schema.Struct({
      page: Schema.optionalKey(
        Schema.String.annotate({
          description: "Such as `guide/threads`, or its address. A link in a page goes from the folder of that page",
        }),
      ),
      words: Schema.optionalKey(
        Schema.NonEmptyString.annotate({
          description: "Finds parts of pages that have them, or of that page. The documentation is in English",
        }),
      ),
    }),
    resumable: true,
    readOnly: true,
    run: Effect.fnUntraced(function* ({ page, words }) {
      const root = app.root();
      const folder = path.join(root ?? "", "docs");
      if (root === undefined || !(yield* Effect.orDie(fs.exists(folder)))) {
        return yield* Tool.failed("This Loft has no documentation with it, as something else serves its app.");
      }
      const pages = (yield* Effect.orDie(fs.readDirectory(folder, { recursive: true }))).flatMap((file) =>
        file.endsWith(".md") ? [file.slice(0, -".md".length).replaceAll(path.sep, "/")] : [],
      );
      const read = (name: string) => Effect.orDie(fs.readFileString(path.join(folder, `${name}.md`)));
      const asked = page
        ?.replace(/^(?:https?:\/\/[^/]+)?\/?(?:docs(?:\/|$))?/, "")
        .replace(/(?:\.(?:md|html))?(?:[?#].*)?$/, "");
      const name = asked === undefined || asked === "" ? FIRST : asked;
      if (!pages.includes(name)) {
        return yield* Tool.failed(`There is no such page: ${name}. Without arguments you get the list of all.`);
      }
      if (words !== undefined) {
        const among = asked === undefined ? pages.filter((one) => one !== FIRST) : [name];
        const parts = yield* Effect.forEach(among.toSorted(), (one) =>
          Effect.map(read(one), (text) => partsOf(one, text)),
        );
        const found = foundIn(parts.flat(), words);
        return found.length === 0
          ? "No page says that. Without arguments you get the list of all pages."
          : found.join("\n");
      }
      return `The person sees this page at ${home}/docs/${name === FIRST ? "" : name}\n\n${yield* read(name)}`;
    }),
  });
});
