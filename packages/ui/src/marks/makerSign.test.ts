import { expect, it } from "vite-plus/test";

import { signOf } from "#/marks/makerSign.ts";

/** Makers without a mark that models.dev has now. */
const MAKERS = [
  "Bytedance Seed",
  "Inclusionai",
  "Xiaomi",
  "Amazon",
  "Microsoft",
  "Sakana",
  "Deepreinforce",
  "Tencent",
  "Baidu",
  "Upstage",
  "Openbmb",
  "Meituan",
  "Poolside",
  "Swiss AI",
  "Thinkingmachines",
  "Arcee AI",
  "Mindlab",
  "IBM",
  "Aion Labs",
  "Liquid",
  "Inception",
  "Vispark",
  "Substrate AI",
  "Ai21",
  "Huawei",
  "Prism ML",
  "Recursive",
  "Subquadratic",
  "Writer",
  "Unbiased",
  "Nousresearch",
];

it("has two letters for a name: of two words, or of the one", () => {
  expect(["Arcee AI", "Upstage", "cpa", "x", "北京 智源"].map((name) => signOf(name).letters)).toEqual([
    "AA",
    "UP",
    "CP",
    "X",
    "北智",
  ]);
});

it("is the same for a name each time, and another one for each maker", () => {
  expect(signOf("Upstage")).toEqual(signOf("upstage"));
  const alike = MAKERS.flatMap((name, index) => {
    const own = signOf(name);
    return MAKERS.slice(index + 1).flatMap((other) => {
      const { letters, hue } = signOf(other);
      const apart = Math.abs(own.hue - hue);
      return letters === own.letters && Math.min(apart, 360 - apart) < 40 ? [`${name} and ${other}`] : [];
    });
  });
  expect(alike).toEqual([]);
});
