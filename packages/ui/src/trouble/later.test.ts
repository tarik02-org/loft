import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { createElement, Suspense } from "react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, expect, it, vi } from "@effect/vitest";

import { later, loadParts } from "./later.ts";

beforeAll(() => {
  // A page that never has anything to do.
  vi.stubGlobal("window", {
    requestIdleCallback: (act: () => void) => {
      act();
      return 0;
    },
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

interface GreetingProps {
  readonly name: string;
}
const Greeting = ({ name }: GreetingProps) => `Hello ${name}`;

/** What is on the page at once, without waiting for anything. */
const drawn = (Part: (props: GreetingProps) => ReactNode) =>
  renderToStaticMarkup(createElement(Suspense, { fallback: "Not here" }, createElement(Part, { name: "Ada" })));

it.live("draws a part at once when it was loaded ahead", () =>
  Effect.gen(function* () {
    const Part = later(() => Promise.resolve(Greeting));
    yield* loadParts;
    expect(drawn(Part)).toBe("Hello Ada");
  }),
);

it.live("has the others when one cannot be loaded, and that one when it can be", () =>
  Effect.gen(function* () {
    let isAway = true;
    const Lost = later(() => (isAway ? Promise.reject(new Error("No connection")) : Promise.resolve(Greeting)));
    const Part = later(() => Promise.resolve(Greeting));
    yield* loadParts;
    expect(drawn(Part)).toBe("Hello Ada");
    expect(drawn(Lost)).toContain("Not here");

    isAway = false;
    yield* loadParts.pipe(
      Effect.map(() => drawn(Lost)),
      waitUntil("the part that was lost", (html) => html === "Hello Ada"),
    );
  }),
);
