import { expect, it } from "@effect/vitest";
import type { OpenThreads } from "@loft/client/thread/OpenThreads";
import { useFork } from "@loft/plugin/client/effects";
import { useStart } from "@loft/plugin/client/start";
import { makeRuntime, RuntimeContext } from "@loft/plugin/host/runtime";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { followPointing } from "#/dock/lookAhead.ts";
import { afterwards, finishDrawing } from "./draw.ts";
import { placeOnPage } from "./page.ts";

// What breaks where nobody waits for it is found in the log, or nowhere.

/** A log, as the errors that are in it. */
const makeLog = () => {
  const errors: Array<string> = [];
  const logger = Logger.make<unknown, void>(({ message, logLevel, cause }) => {
    if (logLevel === "Error") {
      const said = [message]
        .flat()
        .flatMap((part) => (part instanceof Error || !(part instanceof Object) ? [part] : Object.values(part)));
      errors.push([...said.map(String), Cause.pretty(cause)].join(" "));
    }
  });
  return { errors, layer: Layer.succeed(Logger.CurrentLoggers, new Set([logger])) };
};

/** Draws it with a runtime of its own, and nothing else of the app. */
const drawAlone = (layer: Layer.Layer<never>, children: ReactNode) => {
  const place = placeOnPage();
  const root = createRoot(place);
  afterwards(() => {
    root.unmount();
    place.remove();
  });
  flushSync(() => {
    root.render(<RuntimeContext value={makeRuntime(layer)}>{children}</RuntimeContext>);
  });
  finishDrawing();
  return place;
};

function Pressed() {
  const start = useStart();
  return (
    <button type="button" onClick={() => start(Effect.void)}>
      Start
    </button>
  );
}

it("logs what a person started where nothing can tell them that it broke", () => {
  const { errors, layer } = makeLog();
  drawAlone(layer, <Pressed />)
    .querySelector("button")
    ?.click();
  expect(errors).toEqual([expect.stringContaining("Teller")]);
});

function Breaks() {
  useFork(() => Effect.die(new Error("The tide went out")), []);
  return null;
}

it("logs once what broke of a component", () => {
  const { errors, layer } = makeLog();
  drawAlone(layer, <Breaks />);
  expect(errors).toEqual([expect.stringContaining("The tide went out")]);
});

it.effect("logs what broke as somebody pointed at a thread", () => {
  const { errors, layer } = makeLog();
  const threads: OpenThreads["Service"] = {
    open: () => {
      throw new Error("Not opened here");
    },
    show: () => Effect.void,
    ahead: () => Effect.void,
    readyAhead: () => undefined,
    read: () => Effect.die(new Error("The tide went out")),
  };
  return Effect.gen(function* () {
    yield* followPointing(threads);
    const place = placeOnPage();
    afterwards(() => {
      place.remove();
    });
    const link = place.appendChild(document.createElement("a"));
    link.href = "/threads/tides";
    link.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    expect(errors).toEqual([expect.stringContaining("The tide went out")]);
  }).pipe(Effect.provide(layer));
});
