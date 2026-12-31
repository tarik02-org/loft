import { expect, it } from "vite-plus/test";

import { matching } from "./directory.ts";

const one = (id: string, name: string, isBot = false) => ({ service: "slack", place: "T0AC", id, name, isBot });

it("offers ten at most, first those who are called so from the start", () => {
  const all = [one("1", "Zoe Anders"), one("2", "Anna Bot", true), one("3", "Anna Kravets"), one("4", "Andriy")];
  expect(matching(all, "an").map(({ id }) => id)).toEqual(["4", "3", "1", "2"]);
  expect(
    matching(
      Array.from({ length: 30 }, (_, index) => one(`${index}`, `Anna ${index}`)),
      "anna",
    ),
  ).toHaveLength(10);
});
