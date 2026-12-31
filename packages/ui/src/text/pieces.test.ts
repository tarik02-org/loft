import { expect, it } from "vite-plus/test";

import { piecesOf } from "#/text/pieces.ts";

const TEXT =
  "The tides at the north pier come twice a day, and the keeper writes them down each morning before the first boats leave for the islands. ";

it("leaves all pieces but the last one as they are while a text grows", () => {
  const whole = piecesOf(TEXT);
  expect(whole.join("")).toBe(TEXT);
  expect(whole.length).toBeGreaterThan(2);
  for (let length = 1; length <= TEXT.length; length += 1) {
    const now = piecesOf(TEXT.slice(0, length));
    expect(now.join("")).toBe(TEXT.slice(0, length));
    expect(now.slice(0, -1)).toEqual(whole.slice(0, now.length - 1));
  }
});
