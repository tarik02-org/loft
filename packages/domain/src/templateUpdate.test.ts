import { expect, it } from "vite-plus/test";

import { ProviderId } from "./Template.ts";
import type { MachineSpec } from "./Template.ts";
import { templateUpdate } from "./templateUpdate.ts";

const BEFORE: MachineSpec = {
  provider: ProviderId.make("p"),
  image: "node:24",
  cpus: 2,
  memoryMb: 4096,
  setup: "",
  folders: ["~/work"],
  retention: {},
};

it("is none where the template says the same, also of a disk that is as large as usual", () => {
  expect(templateUpdate({ spec: BEFORE, fromTemplate: BEFORE }, { ...BEFORE, folders: ["~/work"] })).toBeUndefined();
  expect(templateUpdate({ spec: BEFORE, fromTemplate: BEFORE }, { ...BEFORE, diskGb: 32 })).toBeUndefined();
});

it("has all that the template says by now, and is only made anew for what it is made with", () => {
  const larger = {
    ...BEFORE,
    memoryMb: 8192,
    folders: ["~/work", "~/data"] as const,
    retention: { coolAfterMinutes: 5 },
  };
  expect(templateUpdate({ spec: BEFORE, fromTemplate: BEFORE }, larger)).toEqual({
    spec: larger,
    parts: ["memoryMb", "folders", "retention"],
    isAnew: false,
  });
  for (const change of [
    { image: "node:26" },
    { setup: "apt-get update" },
    { provider: ProviderId.make("q") },
    { diskGb: 16 },
  ]) {
    expect(templateUpdate({ spec: BEFORE, fromTemplate: BEFORE }, { ...BEFORE, ...change })).toMatchObject({
      isAnew: true,
      parts: Object.keys(change),
    });
  }
  expect(templateUpdate({ spec: BEFORE, fromTemplate: BEFORE }, { ...BEFORE, diskGb: 64 })?.isAnew).toBe(false);
});

it("leaves what a person has changed of this one alone, and takes back what the template no longer says", () => {
  const own = { ...BEFORE, memoryMb: 16_384 };
  expect(templateUpdate({ spec: own, fromTemplate: BEFORE }, { ...BEFORE, memoryMb: 8192 })).toBeUndefined();
  const both = templateUpdate({ spec: own, fromTemplate: BEFORE }, { ...BEFORE, memoryMb: 8192, cpus: 4 });
  expect(both).toMatchObject({ parts: ["cpus"], spec: { cpus: 4, memoryMb: 16_384 } });
  const copied = { ...BEFORE, copies: "always" as const };
  expect(templateUpdate({ spec: copied, fromTemplate: copied }, BEFORE)).toEqual({
    spec: BEFORE,
    parts: ["copies"],
    isAnew: false,
  });
});
