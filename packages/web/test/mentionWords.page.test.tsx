import { draw } from "./draw.ts";

import { mentionsIn, renderMention } from "@loft/domain/Mention";
import { Markdown } from "@loft/ui/Markdown";
import { Tips } from "@loft/ui/Tip";
import { expect, it } from "vite-plus/test";

const wraps = { has: () => false, toggle: () => undefined };

/** What a text in Markdown shows. */
function shown(text: string): string {
  const { place } = draw(
    <Tips>
      <Markdown text={text} wraps={wraps} />
    </Tips>,
  );
  const words = place.textContent;
  return words.trim();
}

it.each([
  "Fix `useView` in tabs",
  "`pnpm check` fails",
  "Import __init__ first",
  "Is *this* it, or ~~that~~",
  "R&amp;D",
  "a <b> c",
  "Fix [the] login \\ page",
])("shows what a mention is called, sign by sign: %s", (label) => {
  const mention = { kind: "thread", id: "9f", label } as const;
  const text = renderMention(mention);
  expect(shown(text)).toBe(label);
  expect(mentionsIn(text)).toEqual([mention]);
});

it("loses no word of one that was written before its signs were kept", () => {
  expect(shown("[@Fix `useView` in **tabs**](loft:thread/9f)")).toBe("Fix useView in tabs");
});
