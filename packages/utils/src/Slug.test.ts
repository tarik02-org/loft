import { expect, it } from "vite-plus/test";

import * as Slug from "./Slug.ts";

it("makes a name of a text in another alphabet too", () => {
  expect(Slug.of("Café ÄÖ")).toBe("cafe-aeoe");
  expect(Slug.of("… !")).toBe("");
});

// Expected are names as the resolution no. 55 of 2010 writes them, and of its own examples those with a rule each.
it.each([
  ["Моя пам'ять", "moia-pamiat"],
  ["Щоденник", "shchodennyk"],
  ["Гарантія", "harantiia"],
  ["ҐАНОК І ЇЖА", "ganok-i-yizha"],
  ["Згорани Розгон", "zghorany-rozghon"],
  ["Єнакієве", "yenakiieve"],
  ["Їжакевич Кадиївка", "yizhakevych-kadyivka"],
  ["Йосипівка Стрий", "yosypivka-stryi"],
  ["Юрій Корюківка", "yurii-koriukivka"],
  ["Яготин Знам’янка", "yahotyn-znamianka"],
  ["Харків Біла Церква", "kharkiv-bila-tserkva"],
  ["Стрий".normalize("NFD"), "stryi"],
])("writes %s as Ukraine does", (text, name) => {
  expect(Slug.of(text)).toBe(name);
});

it("leaves names as they are that were given before", () => {
  const given = ["test-database", "don-t-panic", "c-more", "a", "v1-2-3", "githubtoken", "x".repeat(64)];
  expect(given.map((name) => Slug.of(name))).toEqual(given);
});
