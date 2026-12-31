import { draw } from "./draw.ts";

import type { FolderState } from "@loft/domain/fileTree";
import type { ChangedFile } from "@loft/domain/Repository";
import { waitUntil } from "@loft/domain/testing/waiting";
import type { Anchor } from "@loft/ui/anchor";
import { ChangedTree } from "@loft/ui/ChangedTree";
import { keptHere } from "@loft/ui/kept";
import { PlacesTree } from "@loft/ui/PlacesTree";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Activity, useState } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { beforeAll, vi } from "vite-plus/test";

// A tab that somebody leaves is hidden by React, which ends its effects and begins them anew as they come back.

beforeAll(() => {
  document.documentElement.style.setProperty("--row-height", "28px");
});

/** Draws something in a tab. What is answered leaves the tab, and comes back to it. */
function inTab<Given>(first: Given, drawn: (given: Given) => ReactNode) {
  const told: Array<(now: { readonly isShown: boolean; readonly given: Given }) => void> = [];
  function Tab() {
    const [{ isShown, given }, set] = useState({ isShown: true, given: first });
    told[0] = set;
    return <Activity mode={isShown ? "visible" : "hidden"}>{drawn(given)}</Activity>;
  }
  draw(<Tab />);
  const turn = (isShown: boolean, given: Given) => {
    flushSync(() => {
      told[0]?.({ isShown, given });
    });
  };
  return {
    /** With all that a library does only a moment after it was ended. */
    leave: (given: Given) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      turn(false, given);
      vi.runAllTimers();
      vi.useRealTimers();
    },
    comeBack: (given: Given) => {
      turn(true, given);
    },
  };
}

const rows = () => [
  ...(document.querySelector("file-tree-container")?.shadowRoot?.querySelectorAll<HTMLElement>("[data-item-path]") ??
    []),
];
const paths = () => rows().map((row) => row.dataset["itemPath"] ?? "");
const chosen = () =>
  rows().flatMap((row) => (row.getAttribute("aria-selected") === "true" ? [row.dataset["itemPath"] ?? ""] : []));
const press = (path: string) => {
  flushSync(() => {
    rows()
      .find((row) => row.dataset["itemPath"] === path)
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true, cancelable: true }));
  });
};
const until = (what: string, all: ReadonlyArray<string>) =>
  Effect.sync(paths).pipe(waitUntil(what, (now) => JSON.stringify(now) === JSON.stringify(all)));

const entry = (name: string, kind: "directory" | "file") => ({
  name,
  kind,
  size: 1,
  modifiedAt: 1,
  isIgnored: false,
});
const read = (...entries: ReadonlyArray<ReturnType<typeof entry>>): FolderState => ({
  folder: { entries, isCut: false },
  error: undefined,
});
const COMING: FolderState = { folder: undefined, error: undefined };

it.live("shows the files as they were left, also a folder that was still read then", () =>
  Effect.gen(function* () {
    const top = read(entry("piers", "directory"), entry("tides", "directory"), entry("notes.txt", "file"));
    const before = new Map([
      ["harbour/", top],
      ["harbour/tides/", COMING],
    ]);
    const after = new Map([...before, ["harbour/tides/", read(entry("october.csv", "file"))] as const]);
    const selected: Array<ReadonlyArray<string>> = [];
    const [labels, kept] = [["harbour"], keptHere<Anchor>()];
    const tab = inTab(before, (folders: ReadonlyMap<string, FolderState>) => (
      <PlacesTree
        labels={labels}
        folders={folders}
        marks={[]}
        detailOf={() => undefined}
        selected={selected.at(-1)?.[0]}
        dropAt={undefined}
        kept={kept}
        onSelect={(all) => void selected.push(all)}
        onCarry={() => undefined}
        onFold={() => undefined}
      />
    ));
    const left = ["harbour/", "harbour/piers/", "harbour/tides/", "harbour/notes.txt"];
    yield* until("the files", left);
    press("harbour/notes.txt");
    expect(selected).toEqual([["harbour/notes.txt"]]);
    yield* Effect.sync(chosen).pipe(waitUntil("the chosen file", (now) => now.join(" ") === "harbour/notes.txt"));
    tab.leave(before);
    tab.comeBack(before);
    yield* until("the same files", left);
    expect(chosen()).toEqual(["harbour/notes.txt"]);
    tab.leave(after);
    tab.comeBack(after);
    yield* until("what was read meanwhile", [...left.slice(0, 3), "harbour/tides/october.csv", "harbour/notes.txt"]);
    press("harbour/tides/october.csv");
    expect(selected.at(-1)).toEqual(["harbour/tides/october.csv"]);
  }),
);

const changed = (path: string): ChangedFile => ({ path, from: null, kind: "Modified", added: 1, removed: 0 });

it.live("goes on with the changed files that come after somebody was away", () =>
  Effect.gen(function* () {
    const selected: Array<string> = [];
    const view = { folded: new Set<string>(), onFold: () => undefined, kept: keptHere<Anchor>() };
    const size = { width: null, setWidth: () => undefined };
    const tab = inTab([changed("src/tides.ts")], (files: ReadonlyArray<ChangedFile>) => (
      <ChangedTree files={files} view={view} size={size} onSelect={(path) => void selected.push(path)} />
    ));
    yield* until("the change", ["src/", "src/tides.ts"]);
    const more = [changed("src/tides.ts"), changed("src/waves.ts")];
    tab.leave(more);
    tab.comeBack(more);
    yield* until("both changes", ["src/", "src/tides.ts", "src/waves.ts"]);
    press("src/waves.ts");
    expect(selected).toEqual(["src/waves.ts"]);
  }),
);
