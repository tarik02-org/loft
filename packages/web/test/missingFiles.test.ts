import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const KEY = "loft/reloads";
const VERSION = "/assets/index-one.js";

/** Something of the page that did not come. */
class Lacking {
  readonly file: string;
  readonly isNeeded: boolean;
  constructor(file: string, isNeeded: boolean) {
    this.file = file;
    this.isNeeded = isNeeded;
  }
  matches = () => this.isNeeded;
  getAttribute = (name: string) => (name === "src" ? this.file : null);
}
/** A tab that opens the page again and again, each time with the script anew. */
const makeTab = () => {
  const kept = new Map<string, string>();
  const seen = { reloads: 0, said: Array<string>(), press: () => {} };
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
  });
  const open = async () => {
    const listeners = new Map<string, (event: object) => void>();
    vi.stubGlobal("window", {
      location: {
        reload: () => {
          seen.reloads += 1;
        },
      },
      addEventListener: (name: string, listener: (event: object) => void) => listeners.set(name, listener),
      removeEventListener: (name: string) => listeners.delete(name),
      setTimeout: globalThis.setTimeout,
    });
    vi.stubGlobal("document", {
      documentElement: { hasAttribute: () => false },
      querySelector: () => ({ getAttribute: () => VERSION }),
      createElement: () => ({
        style: {},
        setAttribute: () => {},
        addEventListener: (_name: string, press: () => void) => {
          seen.press = press;
        },
        append: (...parts: ReadonlyArray<{ readonly textContent: string }>) => {
          seen.said = parts.map(({ textContent }) => textContent);
        },
      }),
      body: { append: () => {} },
    });
    vi.stubGlobal("Element", Lacking);
    vi.resetModules();
    await import("../page/firstFiles.ts");
    return (name: string, event: object = {}) => listeners.get(name)?.(event);
  };
  return { seen, open, kept };
};
const lacking = (file: string, isNeeded = true) => ({ target: new Lacking(file, isNeeded) });

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("opens a page again whose files the server does not have, and says so after the third time", async () => {
  const { seen, open, kept } = makeTab();
  for (const times of [1, 2, 3]) {
    const tell = await open();
    // The script and the style are gone together.
    tell("error", lacking(`https://loft.example${VERSION}`));
    tell("error", lacking("https://loft.example/assets/index-one.css"));
    vi.advanceTimersByTime(900);
    expect(seen.reloads).toBe(times - 1);
    vi.advanceTimersByTime(100);
    expect(seen.reloads).toBe(times);
  }
  expect(seen.said).toEqual([]);
  // As `upgrade.ts` reads them.
  expect(kept.get("loft/missing")).toBe(`https://loft.example${VERSION}`);
  expect(JSON.parse(kept.get(KEY) ?? "")).toHaveLength(3);
  expect(JSON.parse(kept.get(KEY) ?? "")[0]).toEqual({ version: VERSION, at: expect.any(Number) });

  (await open())("error", lacking(`https://loft.example${VERSION}`));
  vi.advanceTimersByTime(1000);
  expect(seen).toMatchObject({ reloads: 3, said: ["Loft's server isn't responding", "Try again"] });
  seen.press();
  expect(seen.reloads).toBe(4);

  vi.advanceTimersByTime(60_000);
  (await open())("error", lacking(`https://loft.example${VERSION}`));
  vi.advanceTimersByTime(1000);
  expect(seen.reloads).toBe(5);
});

it("leaves the page alone for what it can do without, and for what is asked for later", async () => {
  const { seen, open } = makeTab();
  const tell = await open();
  tell("error", lacking("https://loft.example/assets/ahead.js", false));
  tell("error", lacking("https://elsewhere.example/script.js"));
  tell("load");
  tell("error", lacking("https://loft.example/assets/later.css"));
  vi.advanceTimersByTime(5000);
  expect(seen).toMatchObject({ reloads: 0, said: [] });
});

it("says so at once where it could not count", async () => {
  const { seen, open } = makeTab();
  vi.stubGlobal("sessionStorage", undefined);
  (await open())("error", lacking(`https://loft.example${VERSION}`));
  vi.advanceTimersByTime(1000);
  expect(seen).toMatchObject({ reloads: 0, said: ["Loft's server isn't responding", "Try again"] });
});
