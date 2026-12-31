import { expect, it } from "vite-plus/test";

import { maskedName } from "./maskedName.ts";

it("shows how a name begins, and not how long it is", () => {
  expect(["octocat", "octocat-of-the-north", "ada", "io", "x"].map(maskedName)).toEqual([
    "oc••••",
    "oc••••",
    "ad••••",
    "i••••",
    "x••••",
  ]);
});

it("does the same with both sides of an e-mail address, whose ending stays", () => {
  expect(
    ["tara@example.com", "jo@x.io", "tara@mail.example.co.uk", "tara@localhost", "@octocat"].map(maskedName),
  ).toEqual(["ta••••@ex••••.com", "j••••@x••••.io", "ta••••@ma••••.uk", "ta••••@lo••••", "@o••••"]);
});
