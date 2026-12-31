import { expect, it } from "vite-plus/test";

import { markdownToWiki } from "../src/server/markdownToWiki.ts";
import { mentionOf } from "../src/server/mentioned.ts";
import { wikiToMarkdown } from "../src/server/wikiToMarkdown.ts";

// The first texts are of issues on https://jira.atlassian.com.

it("reads the markup of a Data Center", () => {
  expect(
    wikiToMarkdown(
      [
        "{panel:bgColor=#e7f4fa}",
        "  *NOTE:* This bug report is for *JIRA Server*. Using *JIRA Cloud*? [See the corresponding bug report|http://jira.atlassian.com/browse/JRACLOUD-62752].",
        "  {panel}",
        "",
        "h3. Steps to Reproduce",
        " # Export a backup from a large JIRA instance (500K+ issues)",
        " # Attempt to anonymize the *entities.xml* file",
        "",
        "{code:java}",
        "/Users/b/entities_clean.xml: *not bold* [x]",
        "{code}",
      ].join("\r\n"),
    ),
  ).toBe(
    [
      "> **NOTE:** This bug report is for **JIRA Server**. Using **JIRA Cloud**? [See the corresponding bug report](http://jira.atlassian.com/browse/JRACLOUD-62752).",
      "",
      "### Steps to Reproduce",
      "",
      "1. Export a backup from a large JIRA instance (500K+ issues)",
      "2. Attempt to anonymize the **entities.xml** file",
      "",
      "```java",
      "/Users/b/entities_clean.xml: *not bold* [x]",
      "```",
    ].join("\n"),
  );
});

it("reads marks within words, and leaves alone what only looks like one", () => {
  expect(wikiToMarkdown("{*}JIRA Server{*}? _yes_ and -no-, {{a_b}}")).toBe("**JIRA Server**? *yes* and ~~no~~, `a_b`");
  expect(wikiToMarkdown("snake_case_name, 2 * 3 * 4, well-known-thing, java -Dlimit=1")).toBe(
    String.raw`snake_case_name, 2 \* 3 \* 4, well-known-thing, java -Dlimit=1`,
  );
  expect(wikiToMarkdown("List<String> & more")).toBe(String.raw`List\<String> & more`);
});

it("reads lists in lists, tables, quotes, people and pictures", () => {
  expect(wikiToMarkdown("* one\n** two\n*# three\n- four")).toBe("- one\n  - two\n  1. three\n- four");
  expect(wikiToMarkdown("||Name||Link||\n|a|[b|https://b.test]|")).toBe(
    "| Name | Link |\n| - | - |\n| a | [b](https://b.test) |",
  );
  expect(wikiToMarkdown("{quote}To search\n{noformat}type = x{noformat}{quote}")).toBe(
    "> To search\n>\n> ```\n> type = x\n> ```",
  );
  expect(wikiToMarkdown("[~ann] see !shot.png|thumbnail!")).toBe("@ann see *(image shot.png, not shown here)*");
  expect(wikiToMarkdown("{unknown:x}kept{unknown}")).toBe("{unknown:x}kept{unknown}");
});

it("keeps an item together that goes on below its line, and what a level was left out for", () => {
  expect(wikiToMarkdown("* one\ngoes on\n** two\n\nout")).toBe("- one\n  goes on\n  - two\n\nout");
  expect(wikiToMarkdown("* one\n*** deep")).toBe("- one\n  - deep");
});

it("leaves an address as it is, so that it can be copied", () => {
  const address = "https://a.test/x_y?a=1&b=2";
  expect(wikiToMarkdown(`see ${address}, [${address}] or [it|${address}]`)).toBe(
    `see ${address}, ${address} or [it](${address})`,
  );
});

it("writes Markdown in the markup of a Data Center", () => {
  expect(
    markdownToWiki(
      [
        "## Why",
        "It is **bad**, *really*: `a{b}` and [docs](https://docs.test).",
        "- one\n  1. two\n- [x] three",
        "```ts\nconst a = [1];\n```",
        "> quoted",
        "| a | b |\n| - | - |\n| 1 | |",
        "A literal {brace} and [box]",
      ].join("\n\n"),
    ),
  ).toBe(
    [
      "h2. Why",
      String.raw`It is {*}bad{*}, {_}really{_}: {{a\{b\}}} and [docs|https://docs.test].`,
      "* one\n*# two\n* \\[x\\] three",
      "{code:ts}\nconst a = [1];\n{code}",
      "{quote}\nquoted\n{quote}",
      "||a||b||\n|1| |",
      String.raw`A literal \{brace\} and \[box\]`,
    ].join("\n\n"),
  );
});

it("reads back what it wrote", () => {
  const markdown = "### Title\n\nSome **bold** and `code`, a [link](https://a.test).\n\n- one\n- two\n\n```js\nx\n```";
  expect(wikiToMarkdown(markdownToWiki(markdown))).toBe(markdown);
});

it("names somebody of a Data Center by the name that they sign in with", () => {
  const text = `Ask ${mentionOf({ id: "JIRAUSER10100", handle: "ann.lee" }, "Ann Lee")}, please`;
  expect(markdownToWiki(text)).toBe("Ask [~ann.lee], please");
});
