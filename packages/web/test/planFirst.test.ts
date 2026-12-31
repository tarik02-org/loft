import { expect, it } from "vite-plus/test";

import { planFirst } from "../build/pageScripts.ts";

const PAGE = `<head><title>Loft</title><style>.plan{}</style><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div></body>`;

it("has the app's layers in their order before any sheet that a part brings into the head", () => {
  const { transformIndexHtml: made } = planFirst();
  if (typeof made !== "object" || !("handler" in made)) {
    throw new Error("It changes no page");
  }
  // SAFETY: it asks nothing of the build that it is in.
  const [head, body] = (made.handler as (html: string) => string)(PAGE).split("</head>");
  expect(head).toMatch(/<\/title><style>@layer properties, theme, base, components, utilities;<\/style>/);
  expect(head).not.toContain("app.css");
  expect(body).toContain(`<link rel="stylesheet" href="/app.css"><div id="root">`);
});
