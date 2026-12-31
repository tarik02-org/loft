import { expect, it } from "@effect/vitest";

import { wrongIn } from "./Workflows.ts";

const RIGHT = `on: push

jobs:
  # What it is for.
  one:
    steps:
      - uses: actions/checkout@v7

      # Why.
      - name: Look
        run: ls

  two:
    steps:
      - name: Look
        run: ls
`;

it("wants jobs and steps apart, and a name for each step that runs something", () => {
  expect(wrongIn("ci.yml", RIGHT)).toEqual([]);
  expect(wrongIn("ci.yml", RIGHT.replace("@v7\n\n", "@v7\n"))).toEqual(["ci.yml:9 there is no empty line above"]);
  expect(wrongIn("ci.yml", RIGHT.replace("ls\n\n  two", "ls\n  two"))).toEqual([
    "ci.yml:12 there is no empty line above",
  ]);
  expect(wrongIn("ci.yml", RIGHT.replace("- name: Look\n        run: ls", "- run: ls"))).toEqual([
    "ci.yml:10 this step has no name",
  ]);
});
