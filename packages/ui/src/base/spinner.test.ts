import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";

import { Spinner } from "#/base/spinner.tsx";

it("turns what is around the glyph, and not the `<svg>`, which the main thread would have to turn", () => {
  const [around, glyph] = renderToStaticMarkup(createElement(Spinner, { size: "sm", className: "shrink-0" })).split(
    "<svg",
  );
  expect(around).toMatch(/animate-spin.*shrink-0/);
  expect(glyph).toContain("size-3.5");
  expect(glyph).not.toContain("animate-");
});
