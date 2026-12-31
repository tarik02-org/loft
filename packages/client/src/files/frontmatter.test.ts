import { describe, expect, it } from "vite-plus/test";

import { frontmatterOf } from "#/files/frontmatter.ts";

/** Each name with what is shown behind it: a text, a list, or YAML with a sign before it. */
const shown = (yaml: string) =>
  Object.fromEntries(
    (frontmatterOf(`---\n${yaml}\n---\nText`)?.entries ?? []).map(({ key, value }) => [
      key,
      value._tag === "Text" ? value.text : value._tag === "List" ? value.items : `yaml: ${value.source}`,
    ]),
  );
const restOf = (text: string) => {
  const front = frontmatterOf(text);
  return front === undefined ? undefined : text.slice(front.end);
};

describe("what a file says of itself", () => {
  it("has texts and lists by their names, and all else as it is written", () => {
    expect(
      shown(
        [
          "name: forms",
          "description: >",
          "  Fills forms,",
          "  one by one.",
          "tags: [pdf, forms]",
          "tools:",
          "- Read",
          '- "Bash(git:*)"',
          "metadata:",
          "  author: mira # who began it",
          "  versions:",
          "    - 1.0",
          "steps:",
          "  - run: a",
          "nothing: []",
        ].join("\n"),
      ),
    ).toEqual({
      name: "forms",
      description: "Fills forms, one by one.",
      tags: ["pdf", "forms"],
      tools: ["Read", "Bash(git:*)"],
      metadata: "yaml: author: mira # who began it\nversions:\n  - 1.0",
      steps: "yaml: - run: a",
      nothing: "yaml: []",
    });
  });

  it("shows dates, numbers and what is empty as somebody wrote them", () => {
    expect(
      shown(
        [
          "date: 2026-12-26",
          "version: 1.0 # the first",
          "id: 12345678901234567890",
          "mode: 0o644",
          "draft: True",
          "none: null",
          "also: ~",
          "empty:",
          'words: ""',
          "years: [2025.0, 2026]",
          "mixed:",
          "  - 1.10",
          "  - null",
          "  - two",
        ].join("\n"),
      ),
    ).toEqual({
      date: "2026-12-26",
      version: "1.0",
      id: "12345678901234567890",
      mode: "0o644",
      draft: "True",
      none: "null",
      also: "~",
      empty: "",
      words: '""',
      years: ["2025.0", "2026"],
      mixed: ["1.10", "null", "two"],
    });
  });

  it("takes names in quotes, and says in which line each is", () => {
    const front = frontmatterOf('---\n# About\n"a: b": 1\n\nlast: 2\n---\n');
    expect(front?.entries.map(({ key, line }) => [key, line])).toEqual([
      ["a: b", 3],
      ["last", 5],
    ]);
  });
});

describe("where it is", () => {
  it("is between two lines at the very beginning, whatever ends lines, and may end with dots", () => {
    expect(restOf("---\na: 1\n---\n# Text\n")).toBe("# Text\n");
    expect(restOf("---\r\na: 1\r\n---\r\nText")).toBe("Text");
    expect(restOf("\uFEFF---\na: 1\n---\nText")).toBe("Text");
    expect(restOf("---\na: 1\n...\nText")).toBe("Text");
    expect(restOf("---\na: 1\n---")).toBe("");
    expect(restOf("---  \na: |\n  ---\n  b\n--- \nText\n---\n")).toBe("Text\n---\n");
  });

  it("is a part of the text where it is none, does not end or cannot be read", () => {
    for (const text of [
      "# Text\n---\na: 1\n---\n",
      "\n---\na: 1\n---\n",
      "---\nA line, and then a text.\n\n---\n",
      "---\n---\nText",
      "---\n# only a comment\n---\n",
      "---\n- a\n- b\n---\n",
      "---\na: 1\n",
      "---\na: [1\n---\n",
      "---\na: 1\na: 2\n---\n",
      "---\nbase: &b\n  c: 1\n<<: *b\n---\n",
      "----\na: 1\n----\n",
      "---",
      "",
    ]) {
      expect([text, frontmatterOf(text)]).toEqual([text, undefined]);
    }
  });
});
