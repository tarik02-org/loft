import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";

import { Trouble } from "./Trouble.tsx";
import { detailsOf } from "./troubleDetails.ts";

const nothing = () => undefined;

it("is drawn with nothing around it, and says what is wrong and what to do", () => {
  const drawn = renderToStaticMarkup(
    createElement(Trouble, { kind: "unreachable", actions: [{ name: "Try again", onAct: nothing }], details: "ECONN" }),
  );
  expect(drawn).toContain('role="alert"');
  expect(drawn).toContain("Loft&#x27;s server isn&#x27;t responding");
  expect(drawn).toContain("Try again");
  // It is folded.
  expect(drawn).toContain("Details");
  expect(drawn).not.toContain("ECONN");
});

it("tells what broke with what caused it, also in a circle", () => {
  const cause = new Error("Too many connections");
  const error = new TypeError("No answer", { cause });
  const text = detailsOf(error, "/threads/1");
  expect(text.startsWith("/threads/1\n")).toBe(true);
  expect(text).toContain("TypeError: No answer");
  expect(text).toMatch(/Caused by Error: Too many connections/);
  cause.cause = error;
  expect(detailsOf(error).length).toBeLessThan(100_000);
  expect(detailsOf("just words")).toBe("just words");
});
