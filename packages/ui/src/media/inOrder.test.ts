import { expect, it } from "vite-plus/test";

import { withDrawn } from "./inOrder.ts";
import type { Media } from "./Media.tsx";

const some = (names: string): ReadonlyArray<Media> =>
  names.split("").map((name) => ({ id: name, kind: "picture", url: `/${name}`, name }));
const namesOf = (all: ReadonlyArray<Media>) => all.map(({ id }) => id).join("");

it.each([
  ["abcd", "bc", "abcd", "all of a thread, of which a part is drawn"],
  ["abcd", "bxc", "abxcd", "one in a text, after what is before it on the page"],
  ["abcd", "xyb", "axybcd", "some before the first that is known"],
  ["abcd", "x", "abcdx", "one that stands alone"],
  ["abc", "bxbc", "abxc", "one that is drawn twice"],
  ["aba", "", "ab", "one that was sent twice"],
  ["", "xy", "xy", "nothing known yet"],
])("puts %s and %s together as %s: %s", (all, drawn, together) => {
  expect(namesOf(withDrawn(some(all), some(drawn)))).toBe(together);
});
