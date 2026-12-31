/// <reference types="vite-plus/client" />

import { afterEach, expect, it, vi } from "vite-plus/test";

const all = import.meta.glob([
  "../src/**/*.{ts,tsx}",
  "../../{domain,utils}/src/**/*.ts",
  "../../plugin/src/client/**/*.{ts,tsx}",
]);
/** What a native app may load of these. */
const modules = Object.entries(all).filter(([file]) => !/\.test\.tsx?$|\/(?:testing|adapters)\//.test(file));

afterEach(() => {
  vi.unstubAllGlobals();
});

it("loads in an engine that has less than a browser", async () => {
  const { Collator, DateTimeFormat, NumberFormat } = Intl;
  // As React Native's: there is no page in Node anyway, but for `navigator`.
  vi.stubGlobal("Intl", { Collator, DateTimeFormat, NumberFormat });
  for (const name of ["crypto", "navigator", "structuredClone", "ReadableStream"]) {
    vi.stubGlobal(name, undefined);
  }
  vi.resetModules();
  const broken = await Promise.all(
    modules.map(([file, load]) =>
      load().then(
        () => [],
        (cause: unknown) => [`${file}: ${String(cause)}`],
      ),
    ),
  );
  expect(broken.length).toBeGreaterThan(300);
  expect(broken.flat()).toEqual([]);
});
