import { describe, expect, it } from "vite-plus/test";

import { KINDS, readCommandFile } from "./commandFile.ts";

const [colons, slashes] = KINDS;
if (colons === undefined || slashes === undefined) {
  throw new Error("Both kinds are needed");
}
const bytes = (text: string) => new TextEncoder().encode(text);

describe("a file", () => {
  it("is called by its path, as its program calls it", () => {
    const word = (kind: typeof colons, path: string) => readCommandFile(kind, path, bytes("Look."))?.word;
    expect([word(colons, "review.md"), word(colons, "tides/check.md")]).toEqual(["review", "tides:check"]);
    expect(word(slashes, "tides/check.md")).toBe("tides/check");
    expect([word(colons, "notes.txt"), word(colons, "two words.md")]).toEqual([undefined, undefined]);
  });

  it("says what it is for and what it takes, or begins with what it is for", () => {
    const head = "---\ndescription: Checks a tide table\nargument-hint: '[harbour] [day]'\nmodel: big\n---\n";
    expect(readCommandFile(colons, "check.md", bytes(`${head}\nCheck $0.\n`))).toEqual({
      word: "check",
      about: "Checks a tide table",
      takes: "[harbour] [day]",
      text: "Check $0.",
      first: 0,
    });
    expect(readCommandFile(slashes, "check.md", bytes("Check it.\nThen say so."))).toMatchObject({
      about: "Check it.",
      takes: "",
    });
  });

  it("is still there with a head that cannot be read, and not if it is empty or not for people", () => {
    expect(readCommandFile(colons, "a.md", bytes("---\ndescription: [\n---\nLook."))).toMatchObject({ text: "Look." });
    expect(readCommandFile(colons, "a.md", bytes("---\ndescription: x\n---\n"))).toBeUndefined();
    expect(readCommandFile(colons, "a.md", bytes("---\nuser-invocable: false\n---\nLook."))).toBeUndefined();
  });
});
