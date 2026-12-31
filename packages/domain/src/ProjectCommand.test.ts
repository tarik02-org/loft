import { describe, expect, it } from "vite-plus/test";

import { filledIn, messageOf } from "./ProjectCommand.ts";

describe("what is written behind it", () => {
  it("stands where all of it is asked for", () => {
    expect(filledIn({ first: 0, text: "Fix $ARGUMENTS now." }, ' the "old pier" ')).toBe('Fix the "old pier" now.');
  });

  it("is counted from nought by the one, where a word that is missing stays asked for", () => {
    const text = "$0 and $1, $ARGUMENTS[0], $2, \\$1.00";
    expect(filledIn({ first: 0, text }, '"old pier" lamp')).toBe("old pier and lamp, old pier, $2, $1.00");
  });

  it("is counted from one by the other, where the last has all that is left", () => {
    expect(filledIn({ first: 1, text: "$1: $2" }, "pier the lamp is out")).toBe("pier: the lamp is out");
    expect(filledIn({ first: 1, text: "$1: $2." }, "pier")).toBe("pier: .");
  });

  it("goes below the text that has no place for it", () => {
    expect(filledIn({ first: 0, text: "Look." }, "at the pier")).toBe("Look.\n\nARGUMENTS: at the pier");
    expect(filledIn({ first: 1, text: "Look." }, "at the pier")).toBe("Look.\n\nat the pier");
    expect(filledIn({ first: 1, text: "Look." }, "  ")).toBe("Look.");
  });

  it("is text, whatever it looks like", () => {
    expect(filledIn({ first: 0, text: "Say $ARGUMENTS and $0" }, "$1 $& $ARGUMENTS")).toBe(
      "Say $1 $& $ARGUMENTS and $1",
    );
  });
});

const isTold = (text: string) => messageOf({ first: 0, text }, "").includes("yourself first");

it("has the agent run what the text wants to be run, and only that", () => {
  expect(["Diff: !`git diff`", "!`ls`", "```!\nls\n```"].map(isTold)).toEqual([true, true, true]);
  expect(["Say `ls`!", "KEY=!`ls`", "```sh\nls\n```"].map(isTold)).toEqual([false, false, false]);
  expect(messageOf({ first: 0, text: "Say $ARGUMENTS" }, "!`ls`")).toBe("Say !`ls`");
});
