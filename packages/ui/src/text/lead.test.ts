import { expect, it } from "vite-plus/test";

import { leadOf } from "./lead.ts";

it("has the first paragraph, its words alone, and what comes after it", () => {
  expect(leadOf("May I run **`msb`** on [your PC](https://a.example)?\n\n**What for**\n\n- one\n- two\n")).toEqual({
    text: "May I run **`msb`** on [your PC](https://a.example)?",
    words: "May I run msb on your PC?",
    rest: "**What for**\n\n- one\n- two",
  });
});

it.each([
  ["a list right under it", "Which?\n- one\n- two", "Which?", "- one\n- two"],
  ["a heading", "## Which?\nThis one", "Which?", "This one"],
  ["code that is only indented", "Which?\n\n    a = 1", "Which?", "    a = 1"],
  ["lines that go on", "Which\none?", "Which one?", ""],
])("ends where the paragraph does: %s", (_name, text, words, rest) => {
  expect(leadOf(text)).toMatchObject({ words, rest });
});

it.each([
  ["it begins with something else", "- one\n- two"],
  ["something at its end says where a link in it leads", "See [this][1]?\n\nMore\n\n[1]: https://a.example"],
  ["there is nothing in it", "  "],
])("leaves a text whole where %s", (_name, text) => {
  expect(leadOf(text)).toBeUndefined();
});
