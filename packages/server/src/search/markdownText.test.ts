import { expect, it } from "vite-plus/test";

import { linksToWords } from "./markdownText.ts";

const LINK = "[@what was said](loft:message/one/42)";

const found = (text: string) => linksToWords(text).map(({ start, end, isAlone }) => [text.slice(start, end), isAlone]);

it("finds what an agent quotes by links, and which of them stand by themselves", () => {
  expect(found(`So:\n\n${LINK}\n\nAnd as ${LINK} says.`)).toEqual([
    [LINK, true],
    [LINK, false],
  ]);
  expect(found(`${LINK}\n${LINK}`)).toEqual([
    [LINK, true],
    [LINK, true],
  ]);
  expect(found(`- ${LINK} is the reason`)).toEqual([[LINK, false]]);
  // In code it is how one is written, and other links are none.
  expect(found(`\`${LINK}\`\n\n\`\`\`md\n${LINK}\n\`\`\`\n\n[@A thread](loft:thread/one)`)).toEqual([]);
  expect(linksToWords("[@not \\] *yet*](loft:message/one/42)")).toMatchObject([{ label: "not \\] *yet*" }]);
});
