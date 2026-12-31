import { expect, it } from "vite-plus/test";

import { bareAddress } from "./Crash.ts";

it("leaves out of an address what may be a secret", () => {
  expect(bareAddress("https://loft.example:4400/threads/1?code=c&state=s#setup=s")).toBe(
    "https://loft.example:4400/threads/1",
  );
  expect(bareAddress("https://kim:hidden@loft.example/")).toBe("https://loft.example/");
  expect(bareAddress("loft-shell://pages/licenses?a=b")).toBe("loft-shell://pages/licenses");
  expect(bareAddress("data:text/html,hidden")).toBe("data:");
  expect(bareAddress("blob:https://loft.example/hidden")).toBe("blob:");
  expect(bareAddress("")).toBeUndefined();
});
