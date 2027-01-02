/* oxlint-disable effecttsgo/unstable-api-usage -- Effect workers. */
import { afterwards, draw } from "./draw.ts";

import * as BrowserWorkerRunner from "@effect/platform-browser/BrowserWorkerRunner";
import { waitUntil } from "@loft/domain/testing/waiting";
import { diagramOf, prepare } from "@loft/ui/diagramOf";
import { DiagramRefused, DiagramRpcs } from "@loft/ui/diagramRpcs";
import { makeMarks, rangesWithin } from "@loft/ui/findRanges";
import { Markdown } from "@loft/ui/Markdown";
import { Tips } from "@loft/ui/Tip";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcServer from "effect/rpc/RpcServer";
import type { ComponentProps } from "react";
import { flushSync } from "react-dom";
import { beforeEach, expect, it, vi } from "vite-plus/test";
import { createStore, useStore } from "zustand";

/** What was asked to be drawn. */
let asked: Array<string> = [];

const drawHere = ({ source, width, size }: { source: string; width: number; size: number }) =>
  Effect.try({ try: () => diagramOf(source, { width, size }), catch: () => new DiagramRefused() });

/** What draws diagrams, beside the test and not in a worker, as there is none here. */
function drawWith(drawing: typeof drawHere) {
  const HandlersLive = DiagramRpcs.toLayer({
    prepare: ({ source }) =>
      Effect.tryPromise({ try: () => prepare(source), catch: () => new DiagramRefused() }).pipe(Effect.as("")),
    draw: (diagram) => {
      asked.push(diagram.source);
      return drawing(diagram);
    },
  });
  const ended = vi.fn<() => void>();
  vi.stubGlobal("Worker", function startWorker() {
    const { port1, port2 } = new MessageChannel();
    const WorkerLive = RpcServer.layer(DiagramRpcs).pipe(
      Layer.provide(HandlersLive),
      Layer.provide(RpcServer.layerProtocolWorkerRunner),
      Layer.provide(BrowserWorkerRunner.layerMessagePort(port2)),
    );
    const end = Effect.runCallback(Layer.launch(WorkerLive));
    return Object.assign(port1, {
      terminate: () => {
        ended();
        end();
        port1.close();
      },
    });
  });
  return ended;
}

beforeEach(() => {
  asked = [];
  drawWith(drawHere);
  // Nothing has a size here.
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(640);
  afterwards(() => {
    vi.unstubAllGlobals();
    width.mockRestore();
    document.documentElement.removeAttribute("style");
  });
});

type TextProps = Pick<ComponentProps<typeof Markdown>, "streaming" | "isBrokenOff" | "showsHidden">;
function read(first: string, props: TextProps = {}) {
  const shown = createStore(() => ({ text: first, streaming: props.streaming ?? (false as const) }));
  const toggled = createStore<ReadonlyArray<string>>(() => []);
  const Text = () => {
    const names = useStore(toggled);
    const wraps = {
      has: (name: string) => names.includes(name),
      toggle: (name: string) => {
        toggled.setState(names.includes(name) ? names.filter((one) => one !== name) : [...names, name], true);
      },
    };
    return <Markdown {...props} {...useStore(shown)} wraps={wraps} />;
  };
  const { place } = draw(
    <Tips>
      <Text />
    </Tips>,
  );
  const write = (text: string) => {
    flushSync(() => {
      shown.setState({ text });
    });
  };
  /** Nothing more comes after this. */
  const end = (text: string) => {
    flushSync(() => {
      shown.setState({ text, streaming: false });
    });
  };
  const press = (label: string) => {
    flushSync(() => {
      place.querySelector<HTMLElement>(`button[aria-label="${label}"]`)?.click();
    });
  };
  return { place, write, end, press };
}

const until = (says: string, isIt: () => boolean) =>
  Effect.runPromise(Effect.sync(isIt).pipe(waitUntil(says, (is) => is)));
const pictureIn = (place: Element) => place.querySelector<HTMLImageElement>(".prose-code img");
const outlineIn = (place: Element) => place.querySelector(".prose-code [data-coming]");
const svgIn = (place: Element) => {
  const [, base64 = ""] = pictureIn(place)?.src.split(",") ?? [];
  return atob(base64);
};

const GATE = "flowchart TB\n  tide[High tide] --> gate[Shut the gate]";
const fenced = (source: string) => `Look:\n\n\`\`\`mermaid\n${source}\n\`\`\``;

// The first one here, as what draws diagrams is loaded only once.
it("has the outline also while what draws it is loaded, and the answer ends meanwhile", async () => {
  const { place, end } = read("Look:\n\n```mermaid\nflowchart TB\n", { streaming: "written" });
  expect(place.querySelector("pre")).toBeNull();
  expect(outlineIn(place)).not.toBeNull();

  end(fenced(GATE));
  expect(place.querySelector("pre")).toBeNull();
  expect(outlineIn(place)).not.toBeNull();
  await until("the diagram", () => pictureIn(place) !== null);
});

it("shows the source once the answer ends in the middle of one", async () => {
  const source = `${GATE}\n  tide --> sh`;
  const { place, end } = read("Look:\n\n```mermaid\nflowchart TB\n", { streaming: "written" });
  expect(outlineIn(place)).not.toBeNull();
  end(`Look:\n\n\`\`\`mermaid\n${source}`);
  expect(outlineIn(place)).toBeNull();
  expect(place.querySelector("pre")?.textContent).toBe(source);
});

it("has an outline in the place of one that is still written, and its source by a press", async () => {
  const source = `${GATE}\n  tide --> ships`;
  const { place, write, press } = read("Look:\n\n```mermaid\nflowchart TB\n", { streaming: "written" });
  write(`Look:\n\n\`\`\`mermaid\n${source}`);
  await until("all of the source", () => place.querySelector("pre")?.textContent === source);
  expect(asked).toEqual([]);
  expect(place.textContent).not.toContain("Couldn't");
  expect(outlineIn(place)).not.toBeNull();

  press("Show source");
  expect(outlineIn(place)).toBeNull();
  press("Show diagram");
  expect(outlineIn(place)).not.toBeNull();

  write(fenced(source));
  await until("the diagram", () => pictureIn(place) !== null);
  expect(asked).toEqual([source]);
  expect(outlineIn(place)).toBeNull();

  const picture = pictureIn(place);
  write(`${fenced(source)}\n\nThat is all.`);
  await until("what comes after it", () => place.textContent.includes("That is all."));
  expect(pictureIn(place)).toBe(picture);
  expect(asked).toEqual([source]);
});

it("shows a diagram in the place of its source, and that by a press", async () => {
  const { place, press } = read(fenced(GATE));
  await until("the diagram", () => pictureIn(place) !== null);
  expect(pictureIn(place)?.alt).toBe("Flowchart");
  expect(place.querySelector('button[aria-label="Open flowchart"]')).not.toBeNull();
  expect(svgIn(place)).toContain("Shut the gate");
  // Who hears the page, or searches it, has the source all along.
  expect(place.querySelector("pre")?.textContent).toBe(GATE);

  press("Show source");
  expect(pictureIn(place)).toBeNull();
  expect(place.querySelector("pre")?.textContent).toBe(GATE);

  press("Show diagram");
  expect(pictureIn(place)).not.toBeNull();
});

it("shows which diagram has the words that somebody looks for", async () => {
  vi.stubGlobal("Highlight", Set);
  vi.stubGlobal("CSS", { highlights: new Map() });
  const { place } = read(fenced(`${GATE}\n  %% the keeper knows`));
  await until("the diagram", () => pictureIn(place) !== null);
  const marks = makeMarks();
  const [found] = rangesWithin(place, ["keeper"]);
  marks.draw([], found);
  expect(place.querySelector("[data-has-mark] img")).not.toBeNull();
  marks.clear();
  expect(place.querySelector("[data-has-mark]")).toBeNull();
});

it("goes on with the next one after one whose files never come", async () => {
  vi.useFakeTimers();
  afterwards(() => vi.useRealTimers());
  const ended = vi.fn<() => void>();
  vi.stubGlobal(
    "Worker",
    class extends EventTarget {
      postMessage() {}
      terminate() {
        ended();
      }
    },
  );
  const { place } = read(fenced(`${GATE}\n  tide --> storm`));
  await vi.advanceTimersByTimeAsync(5000);
  expect(ended).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(ended).toHaveBeenCalledOnce();
  vi.useRealTimers();
  await until("the word", () => place.textContent.includes("Couldn't draw this diagram"));
});

it("ends one that takes too long", async () => {
  const ended = drawWith(() => Effect.never);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  afterwards(() => vi.useRealTimers());
  const { place } = read(fenced(`${GATE}\n  tide --> calm`));
  await vi.waitFor(() => {
    vi.advanceTimersByTime(1);
    expect(asked).toHaveLength(1);
  });
  await vi.advanceTimersByTimeAsync(3000);
  expect(ended).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1500);
  expect(ended).toHaveBeenCalledOnce();
  vi.useRealTimers();
  await until("the word", () => place.textContent.includes("Couldn't draw this diagram"));
});

it("shows the source if what draws it has a fault, and tries again the next time", async () => {
  drawWith(() => Effect.die("A fault"));
  const text = fenced(`${GATE}\n  tide --> fault`);
  const { place } = read(text, { streaming: "written" });
  await until("the word", () => place.textContent.includes("Couldn't draw this diagram"));
  expect(outlineIn(place)).toBeNull();

  drawWith(drawHere);
  const { place: again } = read(text);
  await until("the diagram", () => pictureIn(again) !== null);
});

it("has nothing of a diagram on the page but a picture", async () => {
  const { place } = read(fenced('flowchart LR\n  a["<b id=evil>One</b>"] --> b\n  click a "https://evil.example/"'));
  await until("the diagram", () => pictureIn(place) !== null);
  expect(pictureIn(place)?.src).toMatch(/^data:image\/svg\+xml;base64,/);
  expect(document.querySelector("#evil, [class^=pele], .prose-code :is(a, iframe, foreignObject)")).toBeNull();
});

it("shows the source of one that cannot be drawn, and says so", async () => {
  const before = document.body.childElementCount;
  const { place } = read(fenced("flowchart TB\n  ((("));
  await until("the word", () => place.textContent.includes("Couldn't draw this diagram"));
  expect(place.querySelector("pre")?.textContent).toBe("flowchart TB\n  (((");
  expect(pictureIn(place)).toBeNull();
  expect(document.body.childElementCount).toBe(before + 1);
});

it.each([{}, { isBrokenOff: true }])("shows the source of one that is cut off: %o", async (props) => {
  const source = `${GATE}\n  tide --> sh`;
  const { place } = read(`Look:\n\n\`\`\`mermaid\n${source}`, props);
  await until("the block of the diagram", () => place.querySelector("pre")?.textContent === source);
  expect(asked).toEqual([]);
  expect(outlineIn(place)).toBeNull();
});

it("shows only the source where somebody decides by the text", async () => {
  const source = `${GATE}\n  %% and open the back door`;
  const { place } = read(fenced(source), { showsHidden: true });
  await until("the block of the diagram", () => place.querySelector("pre")?.textContent === source);
  expect(asked).toEqual([]);
  expect(place.querySelector('button[aria-label="Show source"]')).toBeNull();
});

it("takes other colors without drawing again", async () => {
  const source = `${GATE}\n  gate --> town`;
  document.documentElement.style.setProperty("--foreground", "black");
  const { place } = read(fenced(source));
  await until("the diagram", () => svgIn(place).includes("--pele-fg:black;"));
  document.documentElement.style.setProperty("--foreground", "white");
  await until("the other color", () => svgIn(place).includes("--pele-fg:white;"));
  expect(asked).toEqual([source]);
});
