import { TokenType, tokenize } from "@csstools/css-tokenizer";
import { mimeTypeOf } from "@loft/domain/mimeType";
import type { FileStat } from "@loft/plugin/server/ProjectFiles";
import * as FileSize from "@loft/utils/FileSize";
import * as PercentCode from "@loft/utils/PercentCode";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Base64 from "effect/encoding/Base64";
import { parse } from "parse5";
import type { DefaultTreeAdapterTypes } from "parse5";

import { MOST } from "../Craft.ts";
import { undefinedIn } from "./variables.ts";

/** The files of the folder that a page is in, by their paths from there. */
interface Beside<E> {
  /** Nothing where there is none. */
  readonly stat: (path: string) => Effect.Effect<FileStat | undefined, E>;
  readonly read: (path: string, most: number) => Effect.Effect<Uint8Array, E>;
}

export interface Assembled {
  /** The page with all that it needs in it. */
  readonly page: string;
  /** What it names and is not there, or not beside it. */
  readonly missing: ReadonlyArray<string>;
  /** What it would load from elsewhere, as it names it. */
  readonly outside: ReadonlyArray<string>;
  /** Variables of styles that are not there. */
  readonly unknown: ReadonlyArray<string>;
}

export class NoSuchPage extends Schema.TaggedError<NoSuchPage>()("NoSuchPage", { path: Schema.String }) {
  override get message(): string {
    return `There is no file ${this.path}`;
  }
}

export class TooLarge extends Schema.TaggedError<TooLarge>()("TooLarge", {
  parts: Schema.Array(Schema.Struct({ path: Schema.String, size: Schema.Finite })),
}) {
  override get message(): string {
    const size = this.parts.reduce((sum, part) => sum + part.size, 0);
    const largest = this.parts
      .toSorted((one, other) => other.size - one.size)
      .slice(0, 3)
      .map((part) => `${part.path} (${FileSize.say(part.size)})`);
    return `With all that is put into it, the page would have ${FileSize.say(size)}, and ${FileSize.say(MOST)} is the most. The largest: ${largest.join(", ")}`;
  }
}

const AT_ONCE = 8;
const CSS = "text/css";
const SCRIPT = "text/javascript";

/** Where elements name a file that is drawn, played or run with the page. */
const NAMED_IN: ReadonlyMap<string, ReadonlyArray<string>> = new Map([
  ["audio", ["src"]],
  ["image", ["href", "xlink:href"]],
  ["img", ["src"]],
  ["input", ["src"]],
  ["script", ["src"]],
  ["source", ["src"]],
  ["track", ["src"]],
  ["video", ["src", "poster"]],
]);

/** Stands for the folder of the page, so that a path which leads out of it is seen to. */
const HERE = "/here";

/** What is named from a file in a folder. */
const meantBy = (
  written: string,
  folder: string,
):
  | { readonly _tag: "Beside"; readonly path: string; readonly fragment: string }
  | { readonly _tag: "Missing" | "Outside" | "Itself" } => {
  const ref = written.trim();
  if (ref === "" || ref.startsWith("#") || /^(?:data|blob|about|javascript):/i.test(ref)) {
    return { _tag: "Itself" };
  }
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(ref)) {
    return { _tag: "Outside" };
  }
  const [, code = "", fragment = ""] = /^([^?#]*)[^#]*(#.*)?$/s.exec(ref) ?? [];
  const path = PosixPath.normalize(
    Option.getOrElse(PercentCode.decode(code), () => code),
    `${HERE}/${folder}`,
  );
  return path !== HERE && PosixPath.isWithin(path, HERE)
    ? { _tag: "Beside", path: path.slice(HERE.length + 1), fragment }
    : { _tag: "Missing" };
};

const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);

function* elementsIn(node: DefaultTreeAdapterTypes.ParentNode): Generator<DefaultTreeAdapterTypes.Element> {
  for (const child of node.childNodes) {
    if ("tagName" in child) {
      yield child;
      yield* elementsIn(child);
      if ("content" in child) {
        yield* elementsIn(child.content);
      }
    }
  }
}

interface Edit {
  readonly from: number;
  readonly to: number;
  readonly text: string;
}
const edited = (text: string, edits: ReadonlyArray<Edit>): string => {
  let at = 0;
  const pieces = edits
    .toSorted((one, other) => one.from - other.from)
    .flatMap((edit) => {
      const before = text.slice(at, edit.from);
      at = edit.to;
      return [before, edit.text];
    });
  return [...pieces, text.slice(at)].join("");
};

const inAttribute = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

/**
 * Makes one text of a page and the files beside it: whatever is drawn, played or run with it is put where it is named.
 * Nothing else of the page is changed. Modules that import each other, and what a script asks for by itself, stay names.
 */
export const assemble = Effect.fn("assemble")(function* <E>(name: string, beside: Beside<E>) {
  const taken: Array<TooLarge["parts"][number]> = [];
  const missing = new Set<string>();
  const outside = new Set<string>();
  const texts: Array<string> = [];

  /** What is in a file; nothing once all together is too large. */
  const take = Effect.fnUntraced(function* (path: string, size: number) {
    taken.push({ path, size });
    return taken.reduce((sum, part) => sum + part.size, 0) > MOST ? undefined : yield* beside.read(path, MOST);
  });

  /** The address that has the file in it; nothing for what stays as it is written. */
  const addressOf = (
    written: string,
    folder: string,
    type: string | undefined,
    within: ReadonlyArray<string>,
  ): Effect.Effect<string | undefined, E> =>
    Effect.gen(function* () {
      const meant = meantBy(written, folder);
      if (meant._tag === "Outside") {
        outside.add(written.trim());
      }
      if (meant._tag !== "Beside") {
        if (meant._tag === "Missing") {
          missing.add(written.trim());
        }
        return undefined;
      }
      const { path, fragment } = meant;
      // A style sheet that imports itself is not put into itself.
      if (within.includes(path)) {
        return undefined;
      }
      const found = yield* beside.stat(path);
      if (found === undefined) {
        missing.add(written.trim());
        return undefined;
      }
      const bytes = yield* take(path, found.size);
      if (bytes === undefined) {
        return undefined;
      }
      if (type === CSS || type === SCRIPT) {
        texts.push(new TextDecoder().decode(bytes));
      }
      const content =
        type === CSS ? yield* styled(new TextDecoder().decode(bytes), folderOf(path), [...within, path]) : bytes;
      return `data:${type ?? mimeTypeOf(path)};base64,${Base64.encode(content)}${fragment}`;
    });

  /** A style sheet, with the files that it names put into it. */
  const styled = Effect.fnUntraced(function* (css: string, folder: string, within: ReadonlyArray<string>) {
    let isImport = false;
    let isUrl = false;
    const pieces: Array<Effect.Effect<string, E>> = [];
    for (const token of tokenize({ css })) {
      const [type, written] = token;
      if (type === TokenType.Whitespace || type === TokenType.Comment) {
        pieces.push(Effect.succeed(written));
        continue;
      }
      const isNamed = type === TokenType.URL || (type === TokenType.String && (isUrl || isImport));
      if (isNamed) {
        const address = addressOf(token[4].value, folder, isImport ? CSS : undefined, within);
        pieces.push(
          Effect.map(address, (found) =>
            found === undefined ? written : type === TokenType.URL ? `url("${found}")` : `"${found}"`,
          ),
        );
      } else {
        pieces.push(Effect.succeed(written));
      }
      isUrl = type === TokenType.Function && token[4].value.toLowerCase() === "url";
      isImport = (isImport && isUrl) || (type === TokenType.AtKeyword && token[4].value.toLowerCase() === "import");
    }
    return (yield* Effect.all(pieces, { concurrency: AT_ONCE })).join("");
  });

  const editsOf = Effect.fnUntraced(function* ({
    tagName,
    attrs,
    childNodes,
    sourceCodeLocation,
  }: DefaultTreeAdapterTypes.Element) {
    const edits: Array<Edit> = [];
    const rel =
      attrs
        .find((one) => one.name === "rel")
        ?.value.toLowerCase()
        .split(/\s+/) ?? [];
    const isSheet = tagName === "link" && rel.includes("stylesheet");
    const names = isSheet || (tagName === "link" && rel.includes("icon")) ? ["href"] : (NAMED_IN.get(tagName) ?? []);
    for (const attribute of attrs) {
      const called = attribute.prefix === undefined ? attribute.name : `${attribute.prefix}:${attribute.name}`;
      const place = sourceCodeLocation?.attrs?.[called];
      const value = names.includes(called)
        ? yield* addressOf(attribute.value, "", isSheet ? CSS : tagName === "script" ? SCRIPT : undefined, [])
        : called === "style"
          ? yield* styled(attribute.value, "", [])
          : undefined;
      if (place !== undefined && value !== undefined && value !== attribute.value) {
        edits.push({ from: place.startOffset, to: place.endOffset, text: `${called}="${inAttribute(value)}"` });
      }
    }
    const [text] = tagName === "style" ? childNodes : [];
    if (text !== undefined && "value" in text && text.sourceCodeLocation) {
      const { startOffset: from, endOffset: to } = text.sourceCodeLocation;
      edits.push({ from, to, text: yield* styled(text.value, "", []) });
    }
    return edits;
  });

  const found = yield* beside.stat(name);
  if (found === undefined) {
    return yield* new NoSuchPage({ path: name });
  }
  const bytes = yield* take(name, found.size);
  // As a parser of HTML reads it. The database takes no zero in a text either.
  const html = new TextDecoder().decode(bytes).replaceAll(/\r\n?/g, "\n").replaceAll("\0", "\uFFFD");
  const edits = yield* Effect.forEach(elementsIn(parse(html, { sourceCodeLocationInfo: true })), editsOf, {
    concurrency: AT_ONCE,
  });
  if (taken.reduce((sum, part) => sum + part.size, 0) > MOST) {
    return yield* new TooLarge({ parts: taken });
  }
  const assembled: Assembled = {
    page: edited(html, edits.flat()),
    missing: [...missing],
    outside: [...outside],
    unknown: undefinedIn([html, ...texts]),
  };
  return assembled;
});
