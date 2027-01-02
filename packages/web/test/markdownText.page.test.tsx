import { draw } from "./draw.ts";

import { RepositoryId } from "@loft/domain/Repository";
import { ViewsContext } from "@loft/plugin/host/clientContexts";
import { FileNamesContext } from "@loft/ui/FileName";
import { Tips } from "@loft/ui/Tip";
import type { Anchor } from "@loft/ui/anchor";
import type { NamedFile } from "@loft/utils/fileNames";
import { keptHere } from "@loft/ui/kept";
import type { ComponentProps } from "react";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";
import { createStore, useStore } from "zustand";
import type { StoreApi } from "zustand";

import { MarkdownText, headingIn } from "../src/components/files/MarkdownText.tsx";
import { slugsOf } from "@loft/client/files/markdownFiles";
import { views } from "./keptViews.ts";

const AT = { _tag: "Repository" as const, repositoryId: RepositoryId.make("tides") };

type FollowedProps = Omit<ComponentProps<typeof MarkdownText>, "text"> & { readonly file: StoreApi<string> };
/** A file that is open, with what is in it now. */
const Followed = ({ file, ...props }: FollowedProps) => <MarkdownText text={useStore(file)} {...props} />;

/** What it loads from other servers. */
const outsideIn = (place: Element) =>
  [...place.querySelectorAll("img, source")]
    .map((element) => element.getAttribute("src") ?? element.getAttribute("srcset") ?? "")
    .filter((address) => address.includes("//"));

/** A file of a repository as it is read, and what is asked of the app by presses in it. */
function read(first: string, path = "docs/guide.md") {
  const store = createStore(() => first);
  const opened: Array<NamedFile> = [];
  const headings: Array<string> = [];
  const { place } = draw(
    <ViewsContext value={{ place: views(), person: views(), tab: "one", path: [] }}>
      <FileNamesContext value={{ has: async () => true, open: (file) => opened.push(file) }}>
        <Tips>
          <Followed
            file={store}
            address={{ place: AT, path }}
            place={{
              key: "tides",
              at: AT,
              label: "tides",
              environmentId: undefined,
              environment: "studio",
              folder: "/srv/tides",
              own: undefined,
            }}
            urlOf={(address) => `/file?path=${address.path}`}
            goTo={(name) => headings.push(name)}
            kept={keptHere<Anchor>()}
            handle={null}
          />
        </Tips>
      </FileNamesContext>
    </ViewsContext>,
  );
  const press = (words: string) => {
    flushSync(() => {
      [...place.querySelectorAll<HTMLElement>("a, [role=link]")]
        .find(({ textContent }) => textContent === words)
        ?.click();
    });
  };
  return {
    place,
    opened,
    headings,
    press,
  };
}
/** Each block with the line of the file that it begins in. */
const linesOf = (place: Element) =>
  [...place.querySelectorAll<HTMLElement>("[data-anchor]")].map(
    ({ dataset, tagName }) => `${tagName.toLowerCase()} ${dataset["anchor"]}`,
  );

it("has what a file says of itself in a table above its text, and nothing of it in the text", () => {
  const { place } = read("---\nname: tides\ntags: [a, a]\n---\n# Tides\n");
  const rows = [...place.querySelectorAll("tr")].map((row) => [...row.children].map(({ textContent }) => textContent));
  expect(rows).toEqual([
    ["name", "tides"],
    ["tags", "aa"],
  ]);
  expect(place.querySelector(".prose")?.textContent.trim()).toBe("Tides");
});

it("leaves in the text what cannot be read", () => {
  const { place } = read("---\ntags: [a\n---\n\nText");
  expect(place.querySelector("table")).toBeNull();
  expect(place.textContent).toContain("tags: [a");
});

it("knows the line of each block, which is that of the file and not of what is left of it", () => {
  const { place } = read("---\na: 1\n---\n# Tides\n\n- one\n- two\n\nText\n\n```ts\nx\n```\n");
  expect(linesOf(place)).toEqual(["tr 2", "h1 4", "ul 6", "li 6", "li 7", "p 9", "div 11"]);
});

it("opens links from the folder of the file, and goes to headings", () => {
  const { opened, headings, press } = read(
    "[next](next.md#set-up) [top](/README.md) [here](#%D1%82%D0%B5%D0%BC%D0%B0)",
  );
  press("next");
  press("top");
  press("here");
  expect(opened).toEqual([
    { at: "studio", name: "/srv/tides/docs/next.md", heading: "set-up" },
    { at: "studio", name: "/srv/tides/README.md" },
  ]);
  expect(headings).toEqual(["тема"]);
});

it("shows pictures of the same place, and names those that it cannot show", () => {
  const { place } = read("![A tide](img/a.png) ![Drawn](c.svg) ![Gone](c.pdf) ![Out](../../d.png)");
  expect([...place.querySelectorAll("img")].map((image) => image.getAttribute("src"))).toEqual([
    "/file?path=docs/img/a.png",
    "/file?path=docs/c.svg",
  ]);
  expect(place.textContent).toContain("Gone");
  expect(place.textContent).toContain("Out");
});

it("follows a link that a picture is in, and does not open the picture as well", () => {
  const { place, opened, headings } = read("[![Small](small.png)](large.png) [![Up](up.png)](#top)");
  const [small, up] = place.querySelectorAll("img");
  expect([small?.closest("[aria-haspopup=dialog]"), up?.closest("[aria-haspopup=dialog]")]).toEqual([null, null]);
  small?.click();
  up?.click();
  expect([opened.map(({ name }) => name), headings]).toEqual([["/srv/tides/docs/large.png"], ["top"]]);
});

it("has pictures and links in HTML go by the same rules as in Markdown", () => {
  const { place, opened, press } = read(
    [
      '<p align="center"><img src="./logo.svg" width="120" height="60"> <img src="../../out.png" alt="Out"></p>',
      '<img src="https://a.example/badge.svg"> <img src="data:image/png;base64,x"> <img src="/api/threads">',
      '<a href="next.md#set-up">next</a> <a href="javascript:alert(1)">run</a>',
    ].join("\n\n"),
  );
  expect([...place.querySelectorAll("img")].map((image) => image.getAttribute("src"))).toEqual([
    "/file?path=docs/logo.svg",
    "https://a.example/badge.svg",
  ]);
  expect(place.querySelector("img")?.style.width).toBe("120px");
  expect(place.textContent).toContain("Out");
  press("next");
  expect(opened).toEqual([{ at: "studio", name: "/srv/tides/docs/next.md", heading: "set-up" }]);
  expect(place.innerHTML).not.toContain("javascript:");
});

it("loads pictures from outside at once, with TLS only, and tells their servers nothing of the page", () => {
  const { place } = read(
    '![A](https://a.example/a.png) ![B](http://b.example/b.png)\n\n<picture><source srcset="http://b.example/c.png"><source srcset="https://a.example/d.png"><img src="https://a.example/e.png"></picture>',
  );
  expect(outsideIn(place)).toEqual(["https://a.example/a.png", "https://a.example/d.png", "https://a.example/e.png"]);
  expect([...place.querySelectorAll("img")].map((image) => image.getAttribute("referrerpolicy"))).toEqual([
    "no-referrer",
    "no-referrer",
  ]);
});

it("chooses the picture for light or dark as the app is, and asks for none that is not of the place", () => {
  const { place } = read(
    [
      "<picture>",
      '<source media="(prefers-color-scheme: dark)" srcset="dark.png">',
      '<source media="(prefers-color-scheme: light)" srcset="light.png 1x, light-2.png 2x">',
      '<source media="(min-width: 600px)" srcset="../../out.png">',
      '<img src="light.png">',
      "</picture>",
    ].join(""),
  );
  expect([...place.querySelectorAll("source")].map(({ srcset, media }) => [srcset, media])).toEqual([
    ["/file?path=docs/light.png", ""],
  ]);
});

it("runs nothing", () => {
  const { place } = read('<script>window.ran = 1</script>\n\n<img src="a.png" onerror="window.ran = 1">\n\nText');
  expect(place.querySelector("script")).toBeNull();
  expect(place.querySelector("img")?.getAttribute("onerror")).toBeNull();
  expect(place.textContent.trim()).toBe("Text");
});

it("says no line for what can be folded, and for footnotes, which are elsewhere than in the file", () => {
  const { place } = read("a[^1]\n\n[^1]: b\n\n<details>\n\n- one\n\n</details>\n\nc\n");
  expect(linesOf(place)).toEqual(["p 1", "details 5", "p 11"]);
});

it("finds a heading by the name that an address has for it", () => {
  const { place } = read("# Set up\n\n## Set up\n");
  expect(headingIn(place, "set-up-1", slugsOf)?.tagName).toBe("H2");
  expect(headingIn(place, "nowhere", slugsOf)).toBeUndefined();
  const named = read('<a name="usage"></a>\n\n<h2 id="faq">Questions</h2>\n').place;
  expect(headingIn(named, "usage", slugsOf)?.id).toBe("user-content-usage");
  expect(headingIn(named, "faq", slugsOf)?.tagName).toBe("H2");
  // There and back again, as the text says it itself.
  for (const text of ["a[^1]\n\n[^1]: b", "a[^1]<br>\n\n[^1]: b"]) {
    const noted = read(text).place;
    const links = [...noted.querySelectorAll("a")].map((link) => link.getAttribute("href")?.slice(1) ?? "");
    expect(links.map((name) => headingIn(noted, name, slugsOf) !== undefined)).toEqual([true, true]);
  }
});
