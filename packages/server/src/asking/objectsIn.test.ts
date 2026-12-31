import { expect, it } from "vite-plus/test";

import { objectsIn } from "./objectsIn.ts";

it("finds an object wherever a model puts it", () => {
  const one = '{ "title": "Tides {high}", "why": { "sure": true } }';
  expect(objectsIn(one)).toEqual([one]);
  expect(objectsIn(`Here it is:\n\`\`\`json\n${one}\n\`\`\`\nAnything else?`)).toEqual([one]);
  expect(objectsIn(`[${one}, ${one}]`)).toEqual([one, one]);
  expect(objectsIn(`They write {name} and mean {"a": 1}. So: ${one}`)).toEqual(['{"a": 1}', one]);
});

it("finds none in what is not JSON", () => {
  expect(
    ["Tides at the pier", "{'title': 'Tides'}", "{ title: Tides }", '{"title": "Ti', "}{", '["Tides"]'].map(objectsIn),
  ).toEqual(Array.from({ length: 6 }, () => []));
});

it("ends soon where there is nothing but braces", () => {
  expect(objectsIn("{".repeat(1000) + "}".repeat(1000)).length).toBeLessThanOrEqual(1);
});
