import { draw } from "./draw.ts";

import type { Loaded } from "@loft/domain/changes";
import type { ChangedFile } from "@loft/domain/Repository";
import { waitUntil } from "@loft/domain/testing/waiting";
import { loadedFrom } from "@loft/ui/patch";
import { Toasts } from "@loft/ui/toasts";
import { useWholeFiles } from "@loft/ui/wholeFiles";
import type { ReadWhole } from "@loft/ui/wholeFiles";
import * as Effect from "effect/Effect";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

// Which lines of a file can be shown beside those that have changed, and for how long.

const PATH = "src/tide.ts";
const FILE: ChangedFile = { path: PATH, from: null, kind: "Modified", added: 1, removed: 1 };
const NOW = "one\ntwo\nthree\nfour\nFIVE\nsix\n";
const patchOf = (added: string) =>
  `diff --git a/${PATH} b/${PATH}\n--- a/${PATH}\n+++ b/${PATH}\n@@ -4,3 +4,3 @@\n four\n-five\n+${added}\n six\n`;
/** As it is read anew each time. */
const readAs = (added: string): ReadonlyMap<string, Loaded> =>
  new Map([[PATH, loadedFrom(FILE, { text: patchOf(added), isTooLong: false })]]);

function drawn(read: ReadWhole) {
  let files: ReturnType<typeof useWholeFiles> | undefined;
  const Files = ({ loaded }: { readonly loaded: ReadonlyMap<string, Loaded> }) => {
    files = useWholeFiles(loaded, read);
    return null;
  };
  const { redraw } = draw(<Files loaded={readAs("FIVE")} />);
  const show = (loaded: ReadonlyMap<string, Loaded>) => {
    redraw(<Files loaded={loaded} />);
  };
  const now = () => {
    const diff = files?.loaded.get(PATH)?.diff;
    if (files === undefined || diff === undefined) {
      throw new Error("Nothing is drawn");
    }
    return { ...files, diff };
  };
  return { now, show };
}

it("keeps a file whole while its changes are read again, and lets go of it once something in it is new", () =>
  Effect.gen(function* () {
    let times = 0;
    const { now, show } = drawn(() =>
      Effect.sync(() => {
        times += 1;
        return { now: NOW };
      }),
    );
    flushSync(() => {
      expect(now().ask(PATH)).toBe(true);
    });
    yield* waitUntil("a whole file", (isPartial: boolean) => !isPartial)(Effect.sync(() => now().diff.isPartial));
    const { diff } = now();
    expect(diff.additionLines.join("")).toBe(NOW);
    expect(diff.deletionLines.join("")).toBe(NOW.replace("FIVE", "five"));
    show(readAs("FIVE"));
    expect(now().diff).toBe(diff);
    expect(now().ask(PATH)).toBe(false);
    show(readAs("5"));
    expect(now().diff.isPartial).toBe(true);
    expect(times).toBe(1);
  }).pipe(Effect.runPromise));

it("shows no lines of another file than that of the changes, says so, and can be asked again", () =>
  Effect.gen(function* () {
    draw(<Toasts />);
    let text = NOW.replace("four", "4");
    const { now } = drawn(() => Effect.sync(() => ({ now: text })));
    const { whole, diff } = now();
    const failure = yield* Effect.promise(() => Promise.resolve(whole?.load(diff)).catch((error: unknown) => error));
    expect(failure).toMatchObject({ message: "It has changed since these changes were read." });
    yield* waitUntil("a word on it", (said: string) => said.includes("Couldn't show more of tide.ts: It has changed"))(
      Effect.sync(() => document.body.textContent),
    );
    expect(now().diff.isPartial).toBe(true);
    text = NOW;
    const files = yield* Effect.promise(() => Promise.resolve(whole?.load(diff)));
    expect(files?.oldFile.contents).toBe(NOW.replace("FIVE", "five"));
  }).pipe(Effect.runPromise));

it("tries only once by itself", () =>
  Effect.gen(function* () {
    const { now } = drawn(() => Effect.delay(Effect.fail({ message: "This file is too long to show here." }), 0));
    flushSync(() => {
      now().ask(PATH);
    });
    expect(now().mayCome(PATH)).toBe(true);
    yield* waitUntil("an answer", (mayCome: boolean) => !mayCome)(Effect.sync(() => now().mayCome(PATH)));
    expect(now().ask(PATH)).toBe(false);
  }).pipe(Effect.runPromise));

it("reads a file once for all who want it at a time, and again after it was folded meanwhile", () =>
  Effect.gen(function* () {
    let times = 0;
    const { now, show } = drawn(() =>
      Effect.sync(() => {
        times += 1;
        return { now: NOW };
      }).pipe(Effect.delay(0)),
    );
    const { ask } = now();
    flushSync(() => {
      ask(PATH);
      ask(PATH);
    });
    show(new Map());
    show(readAs("FIVE"));
    flushSync(() => {
      expect(now().ask(PATH)).toBe(true);
    });
    yield* waitUntil("a whole file", (isPartial: boolean) => !isPartial)(Effect.sync(() => now().diff.isPartial));
    expect(times).toBe(2);
    const { diff } = now();
    show(new Map());
    show(readAs("FIVE"));
    expect(now().diff).toBe(diff);
  }).pipe(Effect.runPromise));

it("has nothing to read of a file that is new or deleted", () => {
  const { now, show } = drawn(() => Effect.die("Nobody should ask"));
  for (const kind of ["Added", "Deleted"] as const) {
    const sign = kind === "Added" ? "+" : "-";
    const place = kind === "Added" ? "-0,0 +1" : "-1 +0,0";
    const text = `diff --git a/${PATH} b/${PATH}\n--- a/${PATH}\n+++ b/${PATH}\n@@ ${place} @@\n${sign}one\n`;
    show(new Map([[PATH, loadedFrom({ ...FILE, kind }, { text, isTooLong: false })]]));
    expect(now().ask(PATH)).toBe(false);
  }
});
