import type { FileAddress } from "@loft/domain/FilePlace";
import { showHidden } from "@loft/domain/hiddenText";
import { useViewSet } from "@loft/plugin/client/view";
import { AnchoredScroll } from "@loft/ui/AnchoredScroll";
import type { AnchoredScrollHandle } from "@loft/ui/AnchoredScroll";
import { Markdown } from "@loft/ui/Markdown";
import type { Anchor } from "@loft/ui/anchor";
import { allowHtml, nameOnPage } from "@loft/ui/html";
import type { Kept } from "@loft/ui/kept";
import { TextPlaceContext } from "@loft/ui/textPlace";
import type { TextPlace } from "@loft/ui/textPlace";
import { useMemo } from "react";
import type { Ref } from "react";

import { FrontmatterTable } from "@loft/ui/FrontmatterTable";
import type { Place } from "@loft/client/files/filePlaces";
import { frontmatterOf } from "@loft/client/files/frontmatter";
import { isDrawing, isPicture, linkedFrom, pathFrom, toldFrom } from "@loft/client/files/markdownFiles";

/** Longer ones would hold the page up for more than a moment as they are read, and are shown as they are written. */
export const LONGEST_READ = 128 * 1024;

interface MarkdownTextProps {
  readonly text: string;
  readonly address: FileAddress;
  readonly place: Place;
  /** Where another file of that place can be asked for. */
  readonly urlOf: (address: FileAddress) => string;
  readonly goTo: (heading: string) => void;
  readonly kept: Kept<Anchor | undefined>;
  readonly handle: Ref<AnchoredScrollHandle>;
}

/** A Markdown file as it is meant to be read. */
export function MarkdownText({ text, address, place, urlOf, goTo, kept, handle }: MarkdownTextProps) {
  const wraps = useViewSet("wrapped");
  const { entries, body, firstLine } = useMemo(() => {
    const front = frontmatterOf(text);
    const end = front?.end ?? (text.startsWith("\uFEFF") ? 1 : 0);
    return {
      entries: front?.entries ?? [],
      body: showHidden(text.slice(end)),
      firstLine: text.slice(0, end).split("\n").length,
    };
  }, [text]);
  const { at, path } = { at: address.place, path: address.path };
  const textPlace: TextPlace = {
    from: toldFrom(path, place),
    linked: (file) => linkedFrom(address, place, file),
    picture: (name) => {
      const inside = pathFrom(path, place, name);
      return inside === undefined || !(isPicture(inside) || isDrawing(inside))
        ? undefined
        : urlOf({ place: at, path: inside });
    },
    goTo,
  };
  return (
    <AnchoredScroll
      kept={kept}
      // The keys scroll what has the focus.
      tabIndex={-1}
      handle={handle}
      className="min-h-0 flex-1 cursor-text overflow-auto overscroll-y-contain outline-none"
      contentClassName="mx-auto max-w-3xl px-6 py-5"
    >
      {entries.length > 0 && <FrontmatterTable entries={entries} />}
      <TextPlaceContext value={textPlace}>
        <Markdown text={body} firstLine={firstLine} html={allowHtml} wraps={wraps} />
      </TextPlaceContext>
    </AnchoredScroll>
  );
}

/** The heading that an address names, or another part, such as a footnote or what HTML gives a name. */
export function headingIn(
  root: Element,
  name: string,
  slugsOf: (all: ReadonlyArray<string>) => ReadonlyArray<string>,
): Element | undefined {
  const headings = [...root.querySelectorAll("h1, h2, h3, h4, h5, h6")];
  const at = slugsOf(headings.map(({ textContent }) => textContent)).indexOf(name.toLowerCase());
  const names = new Set([name, nameOnPage(name)]);
  return headings[at] ?? [...root.querySelectorAll("[id]")].find(({ id }) => names.has(id));
}
