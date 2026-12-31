import { expect, it } from "vite-plus/test";

import { leadsTo } from "#/programs/programs.ts";

const placeOf = (address: string) => leadsTo(address).place;

it("says where an access goes by what the address is, and not by what it looks like", () => {
  expect(placeOf("https://claude.ai/callback")).toBe("claude.ai");
  expect(placeOf("https://localhost.evil.example/callback")).toBe("localhost.evil.example");
  expect(placeOf("https://xn--cludeai-9fg.example/")).toBe("xn--cludeai-9fg.example");
  expect(placeOf("https://clаude.ai/")).toMatch(/^xn--/);
  expect(placeOf("http://127.0.0.1:3000/callback")).toContain("on the computer that this browser is on");
  expect(placeOf("com.example.tide:/callback")).toContain("com.example.tide: links");
  expect(placeOf("cursor://localhost/callback")).toContain("cursor: links");
  const kinds = ["https://claude.ai/", "http://localhost:1/", "cursor://localhost/", "com.example.tide:/callback"].map(
    (address) => leadsTo(address).kind,
  );
  expect(kinds).toEqual(["site", "here", "app", "app"]);
});
