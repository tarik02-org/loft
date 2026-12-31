import { expect, it } from "vite-plus/test";

import { withoutPassword } from "./remotes.ts";

it("keeps passwords out of addresses", () => {
  expect(withoutPassword("https://me:s3cret@github.com/a/b.git")).toBe("https://github.com/a/b.git");
  expect(withoutPassword("https://token@github.com/a/b.git")).toBe("https://github.com/a/b.git");
  for (const plain of ["git@github.com:a/b.git", "ssh://git@host:2222/a/b", "../b", "https://github.com/a/b"]) {
    expect(withoutPassword(plain)).toBe(plain);
  }
});
