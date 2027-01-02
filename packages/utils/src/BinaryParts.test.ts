import { expect, it } from "vite-plus/test";

import * as BinaryParts from "./BinaryParts.ts";

const base64 = (bytes: number, sign = 7) => Buffer.alloc(bytes, sign).toString("base64");
const long = base64(12_000);

const thereAndBack = (json: string) => {
  const { rest, parts } = BinaryParts.takeOut(json);
  expect(BinaryParts.putBack(rest, parts)).toBe(json);
  return { rest, parts };
};

it("takes long base64 out of JSON, what is there twice once", () => {
  const other = base64(20_001, 9);
  const json = JSON.stringify({ said: '🖼 "look"', one: { data: long }, text: "after", two: [other, long] });
  const { rest, parts } = thereAndBack(json);
  expect(JSON.parse(rest)).toEqual({ said: '🖼 "look"', one: { data: "" }, text: "after", two: ["", ""] });
  expect(parts.map(({ data, places }) => [data, places.length])).toEqual([
    [long, 2],
    [other, 1],
  ]);
});

it.each([0, 1, 2])("takes what ends with %i signs that fill it up", (filled) => {
  const data = base64(12_003 - filled);
  expect(data.endsWith("=".repeat(filled))).toBe(true);
  expect(thereAndBack(JSON.stringify([data])).parts).toEqual([{ data, places: [2] }]);
});

it.each([
  ["short", base64(3000)],
  ["of no whole length", `${long}A`],
  ["with bits that bytes would lose", `${base64(12_002).slice(0, -2)}B=`],
  ["filled up too far", `${long}====`],
  ["with a line in it", `${long}\n${long}`],
  ["within a longer text", `see ${long}`],
  ["of an address", `data:image/png;base64,${long}`],
])("leaves what is %s", (_, text) => {
  const json = JSON.stringify({ text });
  expect(thereAndBack(json)).toEqual({ rest: json, parts: [] });
});

it("finds it in JSON within JSON", () => {
  expect(thereAndBack(JSON.stringify(`a "${long}`)).parts).toHaveLength(1);
  thereAndBack(JSON.stringify(JSON.stringify({ data: long })));
});

it("does not stumble over one that is very long", () => {
  expect(thereAndBack(JSON.stringify([base64(30_000_000)])).parts).toHaveLength(1);
});
