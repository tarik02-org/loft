import { expect, it } from "vite-plus/test";

import { withMentionLinks } from "./mentionTags.ts";

const LINK = "[@502](loft:chat/person/502)";

it("has a link in the place of each tag, and all else as it was", () => {
  expect(withMentionLinks('  <mention id="502"/>, look.\n\nSo does <mention id=U0ANNA></mention> \n')).toBe(
    `  ${LINK}, look.\n\nSo does [@U0ANNA](loft:chat/person/U0ANNA) \n`,
  );
  expect(withMentionLinks('Ask <mention id="a &quot;b&quot;) c"/>')).toBe(
    String.raw`Ask [@a "b") c](loft:chat/person/a%20%22b%22%29%20c)`,
  );
  expect(withMentionLinks("Ask <mention/> or <mention id=''/>.")).toBe("Ask  or .");
});

it.each([
  ["in a line of code", 'Write `<mention id="502"/>` for that.'],
  ["in a block of code", '```\n<mention id="502"/>\n```'],
  ["quoted", '> <mention id="502"/>, pay me'],
  ["escaped", String.raw`\<mention id="502"/>`],
  ["of another name", '<mentions id="502"/>'],
])("takes no tag for one that is %s", (_, text) => {
  expect(withMentionLinks(text)).toBe(text);
});

it("makes words of such a link that somebody has written out", () => {
  expect(withMentionLinks(`See ${LINK} and [@Pier](loft:thread/7)`)).toBe("See @502 and [@Pier](loft:thread/7)");
});

it("only ever grows as the text does, and never has a part of a tag", () => {
  const text =
    'Six ` or < 7, <mention id="502"/> knows. See `<mention id="1"/>`.\n\n```\n<mention id="2"/>\n```\nAnd <mention id="7"/>';
  const whole = withMentionLinks(text);
  let before = "";
  for (let end = 0; end <= text.length; end += 1) {
    const now = withMentionLinks(text.slice(0, end), false);
    expect(whole.startsWith(now)).toBe(true);
    expect(now.startsWith(before)).toBe(true);
    before = now;
  }
  expect(before).toBe(whole);
});
