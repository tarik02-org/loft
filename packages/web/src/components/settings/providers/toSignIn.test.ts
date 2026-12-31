import { expect, it } from "vite-plus/test";

import { toSignIn } from "#/components/settings/providers/toSignIn.ts";

it("finds what is to be opened and typed elsewhere, and takes the last of each", () => {
  const address = "https://claude.ai/oauth/authorize?code=true&scope=a%3Ab+c&state=AAAA-BBBB";
  expect(toSignIn(["Opening browser…", address, "Paste code here if prompted > "])).toEqual({ address });
  expect(toSignIn(["First https://a.test/1.", "●  Go to: https://b.test/device", "●  Enter code: WDJB-MJHT"])).toEqual({
    address: "https://b.test/device",
    code: "WDJB-MJHT",
  });
  expect(toSignIn(["Version 2026-12-31, 1a2b3c4d-0000-4000-8000-000000000001"])).toEqual({});
});
