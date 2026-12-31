import { expect, it } from "@effect/vitest";

import { wayBackIn } from "./wayBack.ts";

it("takes from an address only what a sign-in comes back with", () => {
  expect(wayBackIn("service", " https://elsewhere.example/cb?state=s%2B1&code=a.b&scope=all&settings=access#x\n")).toBe(
    "/api/connections/callback?code=a.b&state=s%2B1",
  );
  expect(wayBackIn("mcp", "http://localhost/cb?error=access_denied&state=s&iss=https%3A%2F%2Fid.example")).toBe(
    "/api/mcp/callback?state=s&error=access_denied&iss=https%3A%2F%2Fid.example",
  );
});

it("finds none in an address before or after that", () => {
  for (const address of ["", "code=1&state=2", "https://id.example/authorize?state=s", "https://a.example/?code=1"]) {
    expect(wayBackIn("service", address)).toBeUndefined();
  }
});
