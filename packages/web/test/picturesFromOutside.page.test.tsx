import { draw } from "./draw.ts";
import { HOST } from "./page.ts";

import { Markdown } from "@loft/ui/Markdown";
import { Tips } from "@loft/ui/Tip";
import { expect, it } from "vite-plus/test";

/** A text of an agent, a plugin or a person from outside, as a message or an issue shows it. */
const said = (text: string) =>
  draw(
    <Tips>
      <Markdown text={text} wraps={{ has: () => false, toggle: () => undefined }} />
    </Tips>,
  ).place;
const picturesIn = (place: Element) =>
  [...place.querySelectorAll("img")].map((image) =>
    ["src", "loading", "referrerpolicy"].map((name) => image.getAttribute(name)),
  );

it("loads pictures in a message at once, and tells no other server where they are shown", () => {
  expect(picturesIn(said("![A](https://a.example/a.png) ![B](/api/attachments/1)"))).toEqual([
    ["https://a.example/a.png", "lazy", "no-referrer"],
    [`http://${HOST}/api/attachments/1`, "lazy", null],
  ]);
});

it("has the words of a picture that is asked for without TLS, or of nobody", () => {
  const place = said("![One](http://a.example/a.png) ![Two](https://[/a.png) ![Three](data:image/png;base64,x)");
  expect(picturesIn(place)).toEqual([]);
  expect(place.textContent.trim()).toBe("One Two Three");
});
