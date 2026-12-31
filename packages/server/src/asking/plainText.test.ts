import { expect, it } from "vite-plus/test";

import { plainText } from "./plainText.ts";

it("takes the text out of all that a model puts around it", () => {
  const said = [
    "  High water\n",
    "```\nHigh water\n```",
    '```json\n{ "title": "High water" }\n```',
    '{"message":" High water "}',
  ];
  expect(said.map(plainText)).toEqual(said.map(() => "High water"));
});

it("leaves an answer that has more than that as it is", () => {
  const answers = [
    '{"title":"High water","reason":"tides"}',
    '{"height":3}',
    '["High water"]',
    'It is {"title":"High water"}',
    "Do this:\n```\nls\n```",
    "```\none\n```\nand\n```\ntwo\n```",
    "",
  ];
  expect(answers.map(plainText)).toEqual(answers);
});
