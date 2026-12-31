import { expect, it, vi } from "vite-plus/test";

it("has new IDs also where the browser gives none, as on a page without TLS", async () => {
  const random = crypto.getRandomValues.bind(crypto);
  const bare: Partial<Crypto> = { getRandomValues: random };
  vi.stubGlobal("crypto", bare);
  await import("../page/newIds.ts");
  const made = Array.from({ length: 200 }, () => bare.randomUUID?.() ?? "");
  vi.unstubAllGlobals();
  for (const id of made) {
    expect(id).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  }
  expect(new Set(made).size).toBe(made.length);
});
