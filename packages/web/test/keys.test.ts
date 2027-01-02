import type { Command } from "@loft/plugin/client/Command";
import { findAppHotkeyConflicts } from "@tanstack/react-hotkeys";
import type { HotkeyPlatform } from "@tanstack/react-hotkeys";
import { describe, expect, it } from "vite-plus/test";

import { APP_COMMANDS } from "@loft/client/commands/catalog";
import { SHOW_CHANGES } from "@loft/plugin-coding/client/commands";
import { findCommands } from "@loft/client/commands/groups";
import { bindingsOf, conflictsOf, isFree, isKept, keysOf, shownKeys } from "@loft/client/commands/keys";
import { commandsFor } from "../src/commands/pressed.ts";
import type { ChangedKeys, Place } from "@loft/client/commands/keys";
import { browser } from "../src/host/browser.ts";

/** Those of the app, and one of a plugin with a key that means something else in a terminal. */
const COMMANDS: ReadonlyArray<Command> = [...APP_COMMANDS, SHOW_CHANGES];

interface Pressed {
  /** What the layout writes. */
  readonly key: string;
  /** Where the key is. */
  readonly code: string;
  readonly held?: string;
  readonly altGraph?: boolean;
  readonly isComposing?: boolean;
}

/** As a browser tells of it. */
const press = ({ key, code, held = "", altGraph = false, isComposing = false }: Pressed): KeyboardEvent =>
  // SAFETY: matching reads nothing else of an event.
  ({
    key,
    code,
    keyCode: 0,
    ctrlKey: held.includes("ctrl"),
    altKey: held.includes("alt"),
    metaKey: held.includes("cmd"),
    shiftKey: held.includes("shift"),
    isComposing,
    getModifierState: (name: string) => name === "AltGraph" && altGraph,
  }) as unknown as KeyboardEvent;

interface Where {
  readonly place?: Place;
  readonly platform?: HotkeyPlatform;
  readonly changed?: ChangedKeys;
  readonly commands?: ReadonlyArray<Command>;
}
const meant = (pressed: Pressed, { place = "page", platform = "mac", changed = {}, commands = COMMANDS }: Where = {}) =>
  commandsFor(press(pressed), place, bindingsOf(commands, changed), platform).map(({ id }) => id);

const find = (id: string): Command => {
  const command = COMMANDS.find((one) => one.id === id);
  if (command === undefined) {
    throw new Error(`No command ${id}`);
  }
  return command;
};

const K = { key: "k", code: "KeyK" };

describe("what a key means", () => {
  it("is ⌘ on a Mac, and Ctrl elsewhere", () => {
    expect(meant({ ...K, held: "cmd" })).toEqual(["search.open"]);
    expect(meant({ ...K, held: "ctrl" })).toEqual([]);
    for (const platform of ["windows", "linux"] as const) {
      expect(meant({ ...K, held: "ctrl" }, { platform })).toEqual(["search.open"]);
      expect(meant({ ...K, held: "cmd" }, { platform })).toEqual([]);
    }
  });

  it("takes all that is held, and no more", () => {
    expect(meant({ key: "p", code: "KeyP", held: "cmd" })).toEqual(["files.open"]);
    expect(meant({ key: "p", code: "KeyP", held: "cmd shift" })).toEqual(["commands.open"]);
    expect(meant({ key: "p", code: "KeyP", held: "cmd shift alt" })).toEqual([]);
    expect(meant(K)).toEqual([]);
  });

  it("is the same on the Ukrainian layout", () => {
    const written = [
      [{ key: "л", code: "KeyK", held: "cmd" }, "search.open"],
      [{ key: "З", code: "KeyP", held: "cmd shift" }, "commands.open"],
      [{ key: "і", code: "KeyS", held: "cmd shift" }, "thread.settle"],
      [{ key: "б", code: "Comma", held: "cmd" }, "settings.open"],
      [{ key: ".", code: "Slash", held: "cmd" }, "keys.show"],
      [{ key: "Х", code: "BracketLeft", held: "cmd shift" }, "tab.previous"],
      [{ key: "Е", code: "KeyT", held: "cmd shift" }, "tab.reopen"],
      [{ key: "1", code: "Digit1", held: "cmd" }, "tab.go1"],
      [{ key: "1", code: "Digit1", held: "cmd alt" }, "thread.go1"],
    ] as const;
    for (const [pressed, command] of written) {
      expect(meant(pressed)).toEqual([command]);
    }
    expect(meant({ key: "л", code: "KeyK", held: "ctrl" }, { platform: "linux" })).toEqual(["search.open"]);
  });

  it("is the letter that is written, where Latin letters have other places", () => {
    // Dvorak writes K where a US keyboard has V, and Z where it has the slash.
    expect(meant({ key: "k", code: "KeyV", held: "cmd" })).toEqual(["search.open"]);
    expect(meant({ key: "t", code: "KeyK", held: "cmd" })).toEqual(["tab.new"]);
    expect(meant({ key: "z", code: "Slash", held: "cmd" })).toEqual([]);
    // German has the minus there, which makes the page smaller.
    expect(meant({ key: "-", code: "Slash", held: "ctrl" }, { platform: "windows" })).toEqual([]);
  });

  it("is a sign wherever a layout has it", () => {
    expect(meant({ key: "?", code: "Slash", held: "shift" })).toEqual(["keys.show"]);
    expect(meant({ key: "?", code: "Digit7", held: "shift" })).toEqual(["keys.show"]);
  });

  it("is nothing while an input method composes, or AltGr writes a letter", () => {
    expect(meant({ ...K, held: "cmd", isComposing: true })).toEqual([]);
    const altN = { code: "KeyN", held: "ctrl alt" };
    expect(meant({ ...altN, key: "n" }, { platform: "windows" })).toEqual(["thread.new"]);
    expect(meant({ ...altN, key: "ń", altGraph: true }, { platform: "windows" })).toEqual([]);
  });
});

describe("where a key counts", () => {
  const escape = { key: "Escape", code: "Escape" };
  const help = { key: "?", code: "Slash", held: "shift" };
  const stopping = { "agent.stop": ["Escape"] };

  it("leaves a field what writes and ends there", () => {
    expect(meant(help, { place: "field" })).toEqual([]);
    expect(meant(help, { place: "message" })).toEqual([]);
    expect(meant(escape, { place: "field", changed: stopping })).toEqual([]);
    expect(meant({ ...K, held: "cmd" }, { place: "field" })).toEqual(["search.open"]);
  });

  it("goes back from anywhere but where the key is for something in the text", () => {
    const bracket = { key: "[", code: "BracketLeft" };
    const arrow = { key: "ArrowLeft", code: "ArrowLeft", held: "alt" };
    for (const place of ["page", "field", "message", "file", "terminal"] as const) {
      expect(meant({ ...bracket, held: "cmd" }, { place })).toEqual(["page.back"]);
    }
    // It moves lines there.
    expect(meant({ ...bracket, held: "cmd" }, { place: "code" })).toEqual([]);
    expect(meant({ ...bracket, held: "cmd shift" }, { place: "code" })).toEqual(["tab.previous"]);
    // It is Escape there.
    expect(meant({ ...bracket, held: "ctrl" }, { place: "terminal", platform: "linux" })).toEqual([]);
    expect(meant(arrow)).toEqual(["page.back"]);
    // It goes to the word before.
    expect(meant(arrow, { place: "field" })).toEqual([]);
  });

  it("leaves the editor of files what it finds and marks with, and saves from there", () => {
    expect(meant({ key: "f", code: "KeyF", held: "cmd" }, { place: "code" })).toEqual([]);
    expect(meant({ key: "d", code: "KeyD", held: "cmd" }, { place: "code" })).toEqual([]);
    expect(meant(escape, { place: "code", changed: stopping })).toEqual([]);
    expect(meant({ key: "s", code: "KeyS", held: "cmd" }, { place: "code" })).toEqual(["file.save"]);
    expect(meant({ ...K, held: "cmd" }, { place: "code" })).toEqual(["search.open"]);
    expect(meant({ key: "s", code: "KeyS", held: "cmd" }, { place: "file" })).toEqual(["file.save"]);
    expect(meant({ key: "d", code: "KeyD", held: "cmd" }, { place: "file" })).toEqual(["coding/changes"]);
    expect(meant({ key: "s", code: "KeyS", held: "cmd" })).toEqual(["message.stash"]);
  });

  it("edits the last message with the arrow from a message that is empty, and moves in one that is not", () => {
    const up = { key: "ArrowUp", code: "ArrowUp", held: "alt" };
    expect(meant(up, { place: "message" })).toEqual(["message.edit"]);
    expect(meant(up, { place: "field" })).toEqual([]);
  });

  it("leaves the agent at work with Escape on the page and in a message that is empty", () => {
    expect(meant(escape)).toEqual([]);
    expect(meant(escape, { place: "message" })).toEqual([]);
  });

  it("stops the agent with Escape in the same places for who has set that", () => {
    expect(meant(escape, { changed: stopping })).toEqual(["agent.stop"]);
    expect(meant(escape, { place: "message", changed: stopping })).toEqual(["agent.stop"]);
    expect(meant(escape, { place: "terminal", changed: stopping })).toEqual([]);
  });

  it("leaves a terminal all with Ctrl alone, whatever a person binds", () => {
    const changed = { "search.open": ["Control+K", "Control+C", "Control+R", "F1", "Alt+K"] };
    for (const platform of ["mac", "windows", "linux"] as const) {
      const at = { place: "terminal", platform, changed } as const;
      expect(meant({ ...K, held: "ctrl" }, at)).toEqual([]);
      expect(meant({ key: "c", code: "KeyC", held: "ctrl" }, at)).toEqual([]);
      expect(meant({ key: "r", code: "KeyR", held: "ctrl" }, at)).toEqual([]);
      expect(meant({ key: "F1", code: "F1" }, at)).toEqual([]);
      expect(meant({ ...K, held: "alt" }, at)).toEqual([]);
    }
  });

  it("takes ⌘ and Ctrl+Shift from a terminal, but not what copies there", () => {
    expect(meant({ ...K, held: "cmd" }, { place: "terminal" })).toEqual(["search.open"]);
    const P = { key: "P", code: "KeyP", held: "ctrl shift" };
    expect(meant(P, { place: "terminal", platform: "linux" })).toEqual(["commands.open"]);
    const C = { key: "C", code: "KeyC", held: "ctrl shift" };
    expect(meant(C, { place: "terminal", platform: "linux" })).toEqual([]);
    expect(meant(C, { platform: "linux" })).toEqual(["thread.copyLink"]);
  });

  it("means another command in a terminal", () => {
    const D = { key: "d", code: "KeyD", held: "cmd" };
    expect(meant(D)).toEqual(["coding/changes"]);
    expect(meant(D, { place: "terminal" })).toEqual(["terminal.split"]);
  });

  it("leaves everything to what needs all keys", () => {
    expect(meant({ ...K, held: "cmd" }, { place: "own" })).toEqual([]);
    expect(meant(escape, { place: "own", changed: stopping })).toEqual([]);
  });
});

const TAB = { key: "Tab", code: "Tab" };
const PAGE_DOWN = { key: "PageDown", code: "PageDown" };
const DOWN = { key: "ArrowDown", code: "ArrowDown" };
const digit = (place: number) => ({ key: `${place}`, code: `Digit${place}` });

describe("keys of tabs", () => {
  it("are those of a browser, with the real Ctrl on a Mac too", () => {
    for (const platform of ["mac", "windows", "linux"] as const) {
      const mod = platform === "mac" ? "cmd" : "ctrl";
      for (const place of ["page", "field", "message", "file", "code"] as const) {
        const at = { place, platform };
        expect(meant({ key: "}", code: "BracketRight", held: `${mod} shift` }, at)).toEqual(["tab.next"]);
        expect(meant({ ...PAGE_DOWN, held: "ctrl" }, at)).toEqual(["tab.next"]);
        expect(meant({ key: "PageUp", code: "PageUp", held: "ctrl" }, at)).toEqual(["tab.previous"]);
        expect(meant({ ...TAB, held: "ctrl" }, at)).toEqual(["tab.next"]);
        expect(meant({ ...TAB, held: "ctrl shift" }, at)).toEqual(["tab.previous"]);
        expect(meant({ key: "T", code: "KeyT", held: `${mod} shift` }, at)).toEqual(["tab.reopen"]);
        expect(meant({ ...digit(8), held: mod }, at)).toEqual(["tab.go8"]);
        expect(meant({ ...digit(9), held: mod }, at)).toEqual(["tab.last"]);
      }
      expect(meant({ ...DOWN, held: `${mod} alt` }, { platform })).toEqual(["thread.next"]);
    }
  });

  it("are the digits also where a layout writes signs there", () => {
    expect(meant({ key: "&", code: "Digit1", held: "ctrl" }, { platform: "windows" })).toEqual(["tab.go1"]);
  });

  it("leave a terminal, but for those that programs there need", () => {
    const linux = { place: "terminal", platform: "linux" } as const;
    expect(meant({ ...TAB, held: "ctrl" }, linux)).toEqual(["tab.next"]);
    expect(meant({ ...TAB, held: "ctrl shift" }, linux)).toEqual(["tab.previous"]);
    expect(meant({ key: "{", code: "BracketLeft", held: "ctrl shift" }, linux)).toEqual(["tab.previous"]);
    expect(meant({ key: "T", code: "KeyT", held: "ctrl shift" }, linux)).toEqual(["tab.reopen"]);
    // Vim goes through its own tabs with it.
    expect(meant({ ...PAGE_DOWN, held: "ctrl" }, linux)).toEqual([]);
    // Ctrl+4 ends a program.
    expect(meant({ ...digit(4), held: "ctrl" }, linux)).toEqual([]);
    // It completes what is typed.
    expect(meant(TAB, linux)).toEqual([]);
    const mac = { place: "terminal", platform: "mac" } as const;
    expect(meant({ ...TAB, held: "ctrl" }, mac)).toEqual(["tab.next"]);
    expect(meant({ ...PAGE_DOWN, held: "ctrl" }, mac)).toEqual([]);
    expect(meant({ ...digit(4), held: "cmd" }, mac)).toEqual(["tab.go4"]);
  });

  it("leave also what needs all other keys, as no page in a browser gets them", () => {
    const own = { place: "own", platform: "linux" } as const;
    expect(meant({ ...PAGE_DOWN, held: "ctrl" }, own)).toEqual(["tab.next"]);
    expect(meant({ key: "T", code: "KeyT", held: "ctrl shift" }, own)).toEqual(["tab.reopen"]);
    expect(meant({ ...digit(2), held: "ctrl" }, own)).toEqual(["tab.go2"]);
    expect(meant({ key: "p", code: "KeyP", held: "ctrl" }, own)).toEqual([]);
    // One that a person has chosen may be what the page is written in.
    expect(meant({ key: "n", code: "KeyN" }, { ...own, changed: { "tab.next": ["N"] } })).toEqual([]);
  });

  it("stay as a person has chosen them", () => {
    const changed = { "thread.next": ["Mod+Shift+[BracketRight]"] };
    expect(meant({ key: "}", code: "BracketRight", held: "cmd shift" }, { changed })[0]).toBe("thread.next");
  });
});

describe("keys that a person changed", () => {
  it("take the place of the first ones", () => {
    const changed = { "search.open": ["Mod+Shift+K"] };
    expect(meant({ ...K, held: "cmd" }, { changed })).toEqual([]);
    expect(meant({ ...K, held: "cmd shift" }, { changed })).toEqual(["search.open"]);
  });

  it("may be none", () => {
    expect(meant({ ...K, held: "cmd" }, { changed: { "search.open": [] } })).toEqual([]);
  });

  it("go before the first ones of others", () => {
    expect(meant({ ...K, held: "cmd" }, { changed: { "thread.pin": ["Mod+K"] } })).toEqual([
      "thread.pin",
      "search.open",
    ]);
  });

  it("are passed over where they cannot be read, or are of a command that is gone", () => {
    const changed = { "search.open": ["Mod+Nonsense+K", "Mod+U"], "gone/one": ["Mod+J"] };
    expect(meant({ key: "u", code: "KeyU", held: "cmd" }, { changed })).toEqual(["search.open"]);
    // Nor are they shown.
    expect(keysOf(find("search.open"), changed)).toEqual(["Mod+U"]);
    expect(meant({ key: "j", code: "KeyJ", held: "cmd" }, { changed })).toEqual(["terminal.toggle"]);
  });
});

describe("conflicts", () => {
  const bindings = bindingsOf(COMMANDS, {});
  const conflicts = (id: string, key: Parameters<typeof conflictsOf>[1]) =>
    conflictsOf(find(id), key, bindings, "mac").map((command) => command.id);

  it("are with others that have the key, and not with itself", () => {
    expect(conflicts("thread.pin", "Mod+K")).toEqual(["search.open"]);
    expect(conflicts("search.open", "Mod+K")).toEqual([]);
    expect(conflicts("thread.pin", "Mod+U")).toEqual([]);
  });

  it("are found however the key is written", () => {
    expect(conflicts("thread.pin", "Meta+K")).toEqual(["search.open"]);
    expect(conflicts("thread.pin", "Mod+{")).toEqual(["tab.previous"]);
    expect(conflicts("thread.pin", "Mod+[Slash]")).toEqual(["keys.show"]);
  });

  it("are none between a terminal and the rest", () => {
    expect(conflicts("thread.pin", "Mod+D")).toEqual(["terminal.split", "coding/changes"]);
    expect(conflicts("terminal.split", "Mod+D")).toEqual([]);
  });

  it("are none among the first keys", () => {
    for (const platform of ["mac", "windows", "linux"] as const) {
      for (const { command, key } of bindings) {
        expect({ key, with: conflictsOf(command, key, bindings, platform) }).toEqual({ key, with: [] });
      }
    }
    const apart = COMMANDS.filter(({ where }) => where !== "terminal" && where !== "file" && where !== "settings");
    const first = Object.fromEntries(apart.map(({ id, keys: [hotkey = null] }) => [id, { hotkey }]));
    expect(findAppHotkeyConflicts(first)).toEqual([]);
  });
});

const shown = (id: string, keys: ReadonlyArray<string>, platform: HotkeyPlatform = "mac") =>
  shownKeys(find(id), { [id]: keys }, browser.keptKeys(platform), platform);

const isOfBrowser = (key: Parameters<typeof isKept>[0], platform: HotkeyPlatform) =>
  isKept(key, browser.keptKeys(platform), platform);

describe("keys that a page does not get", () => {
  it("are told of, and another one is shown", () => {
    expect(isOfBrowser("Mod+W", "mac")).toBe(true);
    expect(isOfBrowser("Mod+K", "mac")).toBe(false);
    expect(isOfBrowser("Mod+Shift+[BracketLeft]", "mac")).toBe(true);
    expect(isOfBrowser("Mod+Shift+[BracketLeft]", "linux")).toBe(false);
    expect(shown("tab.close", ["Mod+W", "Mod+Alt+W"])).toEqual(["Mod+Alt+W"]);
    expect(shown("tab.close", ["Mod+W"])).toEqual(["Mod+W"]);
    expect(shown("tab.close", [])).toEqual([]);
    expect(shown("tab.next", find("tab.next").keys, "mac")).toEqual(["Mod+Alt+[BracketRight]"]);
    expect(shown("tab.next", find("tab.next").keys, "linux")).toEqual([
      "Mod+Shift+[BracketRight]",
      "Mod+Alt+[BracketRight]",
    ]);
    // Ctrl+D ends what runs in a terminal.
    expect(shown("terminal.split", ["Mod+D"], "mac")).toEqual(["Mod+D"]);
    expect(shown("terminal.split", ["Mod+D"], "linux")).toEqual([]);
  });

  it("are not all that a command has", () => {
    for (const platform of ["mac", "windows", "linux"] as const) {
      const lost = COMMANDS.filter(({ keys }) => keys.length > 0 && keys.every((key) => isOfBrowser(key, platform)));
      expect(lost).toEqual([]);
    }
  });

  it("are those that a page cannot do without", () => {
    expect(isFree("Enter", "mac")).toBe(false);
    expect(isFree("Shift+Tab", "mac")).toBe(false);
    expect(isFree("ArrowDown", "mac")).toBe(false);
    expect(isFree("Mod+Enter", "mac")).toBe(true);
    expect(isFree("F2", "mac")).toBe(true);
    expect(isFree("G", "mac")).toBe(true);
  });
});

const inSettings = (title: string, words?: string): Command => ({
  id: title,
  title,
  group: "Settings",
  keys: [],
  ...(words === undefined ? {} : { words }),
});

it("finds commands by other words too, but those that are called so first", () => {
  const commands = [inSettings("Keychain", "passwords tokens"), inSettings("Usage"), inSettings("Security: Password")];
  expect(findCommands(commands, "password").map(({ title }) => title)).toEqual(["Security: Password", "Keychain"]);
  expect(findCommands(commands, "settings usage").map(({ title }) => title)).toEqual(["Usage"]);
});
