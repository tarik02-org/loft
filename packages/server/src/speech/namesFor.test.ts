import { expect, it } from "vite-plus/test";

import { namesFor } from "./namesFor.ts";

const NONE = { words: [], branches: [], project: undefined, thread: undefined, repositories: [] };

it("has what the person set first, that of the nearest place before all, and each once", () => {
  expect(
    namesFor({
      words: ["nimbus", "Loft"],
      branches: ["speech-to-text"],
      project: "Loft",
      thread: "Voice input",
      repositories: ["git@github.com:acme/pier.git", "https://github.com/acme/pier"],
    }),
  ).toEqual(["Loft", "nimbus", "speech-to-text", "Voice input", "pier"]);
});

it("sends no more than a service takes, however much there is", () => {
  const names = namesFor({ ...NONE, words: Array.from({ length: 100 }, (_, nth) => `${"word ".repeat(10)}${nth}`) });
  expect(names.length).toBeGreaterThan(10);
  expect(names.join("").length).toBeLessThanOrEqual(1500);
  expect(namesFor({ ...NONE, thread: "a\nb ".repeat(100) })[0]?.length).toBeLessThanOrEqual(60);
});
