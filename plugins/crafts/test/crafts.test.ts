import { expect, it } from "@effect/vitest";
import { EnvironmentUnavailable } from "@loft/domain/Environment";
import type { FileAddress } from "@loft/domain/FilePlace";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import { ProjectFiles } from "@loft/plugin/server/ProjectFiles";
import { makePluginHost } from "@loft/plugin/testing/pluginHost";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { SHOWN } from "../src/Craft.ts";
import type { Sight } from "../src/Craft.ts";
import { Crafts, CraftsLive } from "../src/server/Crafts.ts";
import { CraftStoreTest } from "../src/server/CraftStoreTest.ts";
import { tools } from "../src/server/tools.ts";
import { undefinedIn } from "../src/server/variables.ts";

const at = (name: string): FileAddress => ({ place: null, path: `/workspace/${name}` });

/** The plugin, over files and versions in memory. */
const makeHere = Effect.fnUntraced(function* () {
  const host = yield* makePluginHost("crafts");
  const files = new Map<string, { readonly bytes: Uint8Array; readonly modifiedAt: number }>();
  let written = 0;
  let isAway = false;
  const asked = <A>(answer: () => A) =>
    Effect.suspend(() =>
      isAway
        ? Effect.fail(
            new EnvironmentUnavailable({ environment: "boat", reason: { _tag: "Asleep" }, detail: "it sleeps" }),
          )
        : Effect.sync(answer),
    );
  const Files = Layer.mock(ProjectFiles, {
    named: ({ path }) => Effect.succeed(at(path)),
    stat: (_, { path }) =>
      asked(() => {
        const found = files.get(path);
        return found && { size: found.bytes.length, modifiedAt: found.modifiedAt };
      }),
    read: (_, { path }) => asked(() => files.get(path)?.bytes ?? new Uint8Array()),
  });
  const context = yield* Layer.build(
    tools.pipe(Layer.provideMerge(CraftsLive), Layer.provide([CraftStoreTest, Files]), Layer.provide(host.layer)),
  );
  const crafts = Context.get(context, Crafts);
  const thread = yield* host.thread();
  return {
    crafts,
    thread,
    write: (name: string, text: string) => {
      written += 1;
      files.set(at(name).path, { bytes: new TextEncoder().encode(text), modifiedAt: written });
    },
    remove: (name: string) => files.delete(at(name).path),
    setAway: (next: boolean) => {
      isAway = next;
    },
    show: (path = "a.html") => host.use(thread, "crafts__show", { path, title: "Tides" }),
    /** What its thread shows of it. */
    cards: Effect.map(host.itemsOf(thread), (all) =>
      all.map(({ item, wakes }) => ({ data: item.kind === SHOWN.id ? item.data : undefined, wakes })),
    ),
    /** What somebody sees who has the tab open, one after another. */
    looking: Effect.gen(function* () {
      const seen: Array<Sight> = [];
      yield* crafts.follow(thread.projectId, at("a.html")).pipe(
        Stream.runForEach((sight) => Effect.sync(() => seen.push(sight))),
        Effect.forkScoped,
      );
      return (what: string, isSo: (last: Sight) => boolean) =>
        Effect.sync(() => seen.at(-1)).pipe(
          passing("2 seconds"),
          waitUntil(what, (last): last is Sight => last !== undefined && isSo(last)),
        );
    }),
  };
});

it.effect("gives a thread a card for each version, and none for a page that is shown as it was", () =>
  Effect.gen(function* () {
    const { write, show, cards, crafts, thread } = yield* makeHere();
    write("a.html", "<h1>one</h1>");
    expect(yield* show()).toEqual({ text: "Shown as version 1.", isError: false });
    expect(yield* show()).toEqual({ text: "Shown as version 1.", isError: false });
    write("a.html", "<h1>two</h1>");
    expect((yield* show()).text).toBe("Shown as version 2.");
    expect(yield* cards).toEqual([
      { data: { file: at("a.html"), title: "Tides", version: 1 }, wakes: false },
      { data: { file: at("a.html"), title: "Tides", version: 2 }, wakes: false },
    ]);
    expect(yield* crafts.list(thread.projectId)).toHaveLength(1);
    expect(yield* crafts.version(thread.projectId, at("a.html"), 1)).toBe("<h1>one</h1>");
  }),
);

it.effect("tells the agent what the page lacks, and why one cannot be shown", () =>
  Effect.gen(function* () {
    const { write, show, cards } = yield* makeHere();
    write("a.html", `<img src="gone.png"><script src="https://cdn.example/x.js"></script>`);
    expect((yield* show()).text).toBe(
      "Shown as version 1. Not found in its folder: gone.png. Not loaded, as it is from outside: https://cdn.example/x.js.",
    );
    expect(yield* show("b.html")).toEqual({ text: "There is no file b.html", isError: true });
    expect((yield* show("notes.md")).isError).toBe(true);
    expect(yield* cards).toHaveLength(1);
  }),
);

it.effect("names variables that neither Loft nor the page has, as what takes them has no color", () =>
  Effect.gen(function* () {
    const { write, show } = yield* makeHere();
    write(
      "look.css",
      "p { color: var(--muted) } b { color: var(--accent, red) } i { border: 1px solid var(--border) }",
    );
    write(
      "a.html",
      `<link rel="stylesheet" href="look.css"><style>:root { --sea: teal } h1 { color: var( --sea ); background: var(--panel) }</style>
      <h1 style="--high: 3px; margin: var(--high)">one</h1><script>root.style.setProperty("--tide", 1); draw("var(--tide)", "var(--step-" + 1 + ")")</script>`,
    );
    const { text } = yield* show();
    expect(text).toMatch(/^Shown as version 1\. Not defined: --panel, --muted\. Loft has --background, .*--radius\.$/);
  }),
);

it("looks for variables in a page of many hyphens in no time", () => {
  const text = "-".repeat(1_000_000);
  const start = performance.now();
  expect(undefinedIn([text, `${text}a`, "--a".repeat(300_000)])).toEqual([]);
  expect(performance.now() - start).toBeLessThan(2000);
});

it.effect("shows a change of the file, and of what is beside it, without a word of the agent", () =>
  Effect.gen(function* () {
    const { write, show, looking } = yield* makeHere();
    write("a.html", `<img src="a.svg">`);
    yield* show();
    const until = yield* looking;
    expect(yield* until("the page", () => true)).toMatchObject({ version: 1, problem: null });
    // It was missing until now.
    write("a.svg", "<svg/>");
    const drawn = yield* until("the picture", ({ page }) => page?.includes("data:image/svg+xml") === true);
    expect(drawn.version).toBe(null);
    yield* show();
    expect((yield* until("its version", ({ version }) => version !== null)).version).toBe(2);
  }),
);

it.effect("shows the last version while the file is out of reach or gone, and the file once it is back", () =>
  Effect.gen(function* () {
    const { write, remove, show, setAway, looking } = yield* makeHere();
    write("a.html", "shown");
    yield* show();
    write("a.html", "not shown yet");
    const until = yield* looking;
    yield* until("the file", ({ page }) => page === "not shown yet");
    setAway(true);
    expect(yield* until("the version", ({ page }) => page === "shown")).toMatchObject({
      version: 1,
      problem: expect.stringContaining("it sleeps"),
    });
    setAway(false);
    yield* until("the file again", ({ page, problem }) => page === "not shown yet" && problem === null);
    remove("a.html");
    expect(yield* until("the version again", ({ page }) => page === "shown")).toMatchObject({
      problem: "There is no file a.html",
    });
  }),
);

it.effect("follows a file that nobody has shown, and says why there is nothing to see", () =>
  Effect.gen(function* () {
    const { write, looking } = yield* makeHere();
    const until = yield* looking;
    expect(yield* until("no file", () => true)).toEqual({
      page: null,
      version: null,
      problem: "There is no file a.html",
    });
    write("a.html", "here");
    expect(yield* until("the file", ({ page }) => page !== null)).toEqual({
      page: "here",
      version: null,
      problem: null,
    });
  }),
);
