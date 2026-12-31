import { expect, it } from "vite-plus/test";

import * as SearchWords from "./SearchWords.ts";

const found = (text: string, query: string) =>
  SearchWords.occurrencesIn(text, SearchWords.of(query)).map(({ start, end }) => text.slice(start, end));

it("finds words in any case and as parts of others, in Ukrainian too", () => {
  expect(found("The ThreadList and threadlists", "threadlist")).toEqual(["ThreadList", "threadlist"]);
  expect(found("ЇЖАК бачив їжака", "Їжак")).toEqual(["ЇЖАК", "їжак"]);
  expect(found("Kyiv, İstanbul", "istanbul")).toEqual(["İstanbul"]);
});

it("takes the ways to type an apostrophe for the same", () => {
  expect(found("у п’ятницю, пʼять", "п'ят")).toEqual(["п’ят", "пʼят"]);
});

it("finds a letter that is written as two signs, at its place in the text", () => {
  // As macOS has the names of files.
  const decomposed = "Мій файл".normalize("NFD");
  expect(found(`${decomposed} тут`, "файл тут")).toEqual(["файл".normalize("NFD"), "тут"]);
});

it("takes all signs for themselves", () => {
  expect(found("a.*b 100% [x] \\d+", ".* % [x] \\d+")).toEqual([".*", "%", "[x]", "\\d+"]);
  expect(found("abc", ".*")).toEqual([]);
});

it("joins what lies over each other", () => {
  expect(SearchWords.apart(SearchWords.occurrencesIn("abcd abc", ["abc", "bcd"]))).toEqual([
    { start: 0, end: 4 },
    { start: 5, end: 8 },
  ]);
});

it("finds a phrase over any space within a line, and no pattern in it", () => {
  const text = "one  two one two\none\ntwo; a.c abc (x y)";
  expect(SearchWords.countIn(text, SearchWords.phrase(" One   two "))).toBe(2);
  expect(SearchWords.countIn(text, SearchWords.phrase("a.c abc"))).toBe(1);
  expect(SearchWords.countIn(SearchWords.fold(text), SearchWords.phrase("(x Y)"))).toBe(1);
  expect(SearchWords.occurrencesIn(text, [SearchWords.phrase("one two")])[0]).toEqual({ start: 0, end: 8 });
});

it.each([
  ["Пам’ять про тести", "пам'ять", true],
  ["Пам'ять про тести", "ПАМ’ЯТЬ тести", true],
  ["The Meridian API", "api mer", true],
  ["The Meridian API", "api grafana", false],
  ["Мій файл".normalize("NFD"), "мій", true],
  ["anything", "  ", true],
  // English has another word for several.
  ["Proxies", "proxy", true],
  ["Repository", "repositories", true],
  ["Keys", "key", true],
  ["Keys", "keies", false],
])("tells whether “%s” has all of “%s”", (text, query, has) => {
  expect(SearchWords.areIn(text, SearchWords.of(query))).toBe(has);
});

it.each([
  ["silpo", "сільпо", true],
  ["Сільпо", "silpo", true],
  ["Наш Сільпо", "silpo nash", true],
  ["Пам’ятка про ліхтарі", "памятка", true],
  ["Пам’ятка про ліхтарі", "pamiatka likhtari", true],
  ["Ольга", "olga", false],
  ["Ольга", "olha", true],
  ["cpp", "c++", false],
  ["anything", "ь", false],
])("finds “%s” by “%s” in letters of another alphabet too: %s", (name, query, has) => {
  expect(SearchWords.areIn(name, SearchWords.of(query))).toBe(has);
});

const marked = (name: string, query: string) =>
  SearchWords.placesInName(name, SearchWords.of(query)).map(({ start, end }) => name.slice(start, end));
it("marks the letters that a name was found by, whichever were typed", () => {
  expect(marked("Наш Сільпо тут", "silpo")).toEqual(["Сільпо"]);
  expect(marked("my silpo-2", "сільпо")).toEqual(["silpo"]);
  // One letter for several is marked as a whole.
  expect(marked("Щоденник", "shch")).toEqual(["Щ"]);
  expect(marked("Стрий".normalize("NFD"), "stryi")).toEqual(["Стрий".normalize("NFD")]);
  expect(marked("Silpo і Сільпо", "silpo")).toEqual(["Silpo"]);
  expect(marked("Tides", "silpo")).toEqual([]);
  expect(marked("All proxies here", "proxy")).toEqual(["proxies"]);
});

it("puts the name that is the word first, then what begins with it, then a word that does, then the rest", () => {
  const names = ["Old silpo lists", "xsilpo", "silporto", "mcp/silpo", "Сільпо", "silpo"];
  const inOrder = ["Сільпо", "silpo", "silporto", "Old silpo lists", "mcp/silpo", "xsilpo"];
  expect(SearchWords.byRank(names, "silpo", (name) => name)).toEqual(inOrder);
  expect(SearchWords.byRank(names, "сільпо", (name) => name)).toEqual(inOrder);
  expect(SearchWords.byRank(names, "", (name) => name)).toEqual(names);
});

const isFound = (query: string) => SearchWords.areBegunIn(["anna.kravets", "Анна Кравець"], query);
it("finds a name by the beginnings of its parts, in any order", () => {
  expect(["an", "kr an", "@anna", "КРАВ", ""].map(isFound)).toEqual([true, true, true, true, true]);
  expect(["nna", "anna b"].map(isFound)).toEqual([false, false]);
  expect(SearchWords.areBegunIn(["Оксана Стрий"], "stry oks")).toBe(true);
});
