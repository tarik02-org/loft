import { expect, it } from "vite-plus/test";

import { outlines } from "../build/outlines.ts";
import { kindOf, PLAN_ID } from "../src/start/plan.ts";

const PAGE = "<html><head><title>Loft</title></head><body><!-- outlines --><div id=root></div></body></html>";

const drawnPage = async (): Promise<string> => {
  const { transformIndexHtml: made } = outlines();
  if (typeof made !== "object" || !("handler" in made)) {
    throw new Error("It draws into no page");
  }
  // SAFETY: it asks nothing of the build that it is in.
  return (made.handler as (html: string) => Promise<string>)(PAGE);
};

it("has an outline in the page for whatever stands at an address, and says when it is shown", async () => {
  const html = await drawnPage();
  expect(html).toContain(`<div id="${PLAN_ID}" role="status" aria-label="Loading">`);
  const paths = ["/", "/threads", "/threads/one", "/projects/one", "/projects", "/environments", "/settings/all"];
  const names = [true, false].flatMap((isPhone) =>
    [...paths.map((path) => kindOf(path, isPhone)), "sign-in"].map((kind) => `${isPhone ? "phone" : "wide"} ${kind}`),
  );
  // In a wide window settings lie over a page, and are none themselves.
  for (const name of names.filter((one) => one !== "wide settings")) {
    expect(html).toContain(`<div data-of="${name}"`);
    expect(html).toContain(`[data-page="${name}"] #${PLAN_ID} [data-of="${name}"]`);
  }
});

it("needs nothing else for it, and says nothing", async () => {
  const html = await drawnPage();
  expect(html).not.toMatch(/<script|<link|url\(|@import|<img/);
  expect(html.replace(/<title>.*?<\/title>|<style>[^]*?<\/style>|<[^>]*>/g, "").trim()).toBe("");
  // The page is asked for on slow lines too.
  expect(html.length).toBeLessThan(20_000);
});
