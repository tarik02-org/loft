import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { describe, expect, it } from "vite-plus/test";

import { allowHtml } from "./html.ts";

/** What comes of a text, without the rules for addresses that `Markdown` has beside this. */
const shown = (text: string) =>
  renderToStaticMarkup(
    createElement(
      ReactMarkdown,
      {
        remarkPlugins: [remarkGfm],
        rehypePlugins: [allowHtml],
        // Not even what the library would leave out by itself.
        urlTransform: (address) => address,
      },
      text,
    ),
  )
    // React has the browser load pictures early, which is no part of the text.
    .replaceAll(/<link rel="preload"[^>]*>/g, "")
    .trim();

describe("HTML that is harmless", () => {
  it("is shown as in a README, with Markdown in it", () => {
    expect(shown('<p align="center"><img src="a.png" width="50%" height="40" alt="A"></p>')).toBe(
      '<p align="center"><img src="a.png" width="50%" height="40" alt="A"/></p>',
    );
    expect(shown("<details open>\n<summary>More</summary>\n\n**bold**\n\n</details>")).toBe(
      '<details open="">\n<summary>More</summary>\n<p><strong>bold</strong></p>\n</details>',
    );
    expect(shown("Press <kbd>Ctrl</kbd><br>H<sub>2</sub>O")).toBe("<p>Press <kbd>Ctrl</kbd><br/>H<sub>2</sub>O</p>");
  });

  it("keeps what Markdown makes itself: tasks, footnotes, the language of code, tables", () => {
    const text = shown("<br>\n\n- [x] a\n\n```ts\nx\n```\n\n|a|\n|-:|\n|1|\n\nb[^1]\n\n[^1]: c");
    expect(text).toContain('<input type="checkbox" disabled="" checked=""/>');
    expect(text).toContain('<code class="language-ts">');
    expect(text).toContain('<td style="text-align:right">1</td>');
    expect(text).toContain('href="#user-content-fn-1"');
  });
});

describe("HTML that is not", () => {
  it.each([
    ["<script>alert(1)</script>"],
    ['<SCRIPT SRC="//evil.example/x.js"></SCRIPT>'],
    ["<style>* { display: none }</style>"],
    ['<iframe src="https://evil.example"></iframe>'],
    ['<iframe srcdoc="<script>alert(1)</script>"></iframe>'],
    ['<object data="https://evil.example"><script>alert(1)</script></object>'],
    ['<embed src="https://evil.example">'],
    ['<svg onload="alert(1)"><script>alert(1)</script><a href="javascript:alert(1)">x</a></svg>'],
    ['<math><mtext><img src="x" onerror="alert(1)"></mtext></math>'],
    ['<video src="https://evil.example" poster="https://evil.example/a.png" autoplay></video>'],
    ['<audio src="https://evil.example"></audio>'],
    ['<base href="https://evil.example/">'],
    ['<meta http-equiv="refresh" content="0;url=https://evil.example">'],
    ['<link rel="stylesheet" href="https://evil.example/a.css">'],
    ["<template><img src=x></template>"],
    ["<noscript><img src=x></noscript>"],
    ['<input type="text" name="password">'],
    ['<input type="image" src="https://evil.example/a.png">'],
    ["<!-- said to nobody -->"],
  ])("leaves nothing of %s", (html) => {
    // What stands in a line has a paragraph around it.
    expect(shown(html)).toMatch(/^(?:<p><\/p>)?$/);
    // Also within a line, where it is read in another way.
    expect(shown(`a ${html} b`)).toMatch(/^<p>a\s+b<\/p>$/);
  });

  it("keeps the words of what is only not known, and nothing that it could do", () => {
    expect(shown('<form action="https://evil.example"><button formaction="//e">Go</button></form>')).toBe("Go");
    expect(shown('<marquee onstart="alert(1)">Hi</marquee>')).toBe("<p>Hi</p>");
    expect(shown('<my-element shadowroot="open">Hi</my-element>')).toBe("<p>Hi</p>");
  });

  it("takes away what runs, how something looks, and what the app goes by", () => {
    expect(
      shown(
        '<div class="fixed inset-0 z-50" style="position:fixed" onclick="alert(1)" role="dialog" tabindex="0" contenteditable data-anchor="1" data-find="off" aria-hidden="true" hidden is="x" slot="a" popover accesskey="k" background="//e">a</div>',
      ),
    ).toBe("<div>a</div>");
    expect(
      shown('<img src="a.png" onerror="alert(1)" onload="x" srcset="//e 2x" usemap="#m" lowsrc="//e" width="99999">'),
    ).toBe('<img src="a.png"/>');
  });

  it("gives names a prefix, so that none stands for something of the app", () => {
    expect(shown('<a id="root" name="getElementById">a</a>')).toBe(
      '<p><a id="user-content-root" name="user-content-getElementById">a</a></p>',
    );
  });

  it.each([
    "javascript:alert(1)",
    " javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "java\tscript:alert(1)",
    "&#106;avascript:alert(1)",
    "\u0001javascript:alert(1)",
    "vbscript:x",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "blob:https://loft.example/1",
  ])("leads nowhere by %s", (address) => {
    const text = shown(`<a href="${address}">a</a> <img src="${address}">`);
    expect(text).not.toMatch(/href=|src=/);
  });

  it("does not let broken HTML out of its place", () => {
    expect(shown("<p align=center>\n\n</div></body></html><script>\n\nText")).not.toContain("script");
    expect(shown('<img src="a.png" alt="</p><script>alert(1)</script>">')).not.toMatch(/<script/i);
    expect(shown('<a title="><img src=x onerror=alert(1)>">a</a>')).not.toMatch(/<img/i);
  });
});
