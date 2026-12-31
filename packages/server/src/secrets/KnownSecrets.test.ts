import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Redacted from "effect/Redacted";

import { KnownSecrets } from "./KnownSecrets.ts";

const { know, hide } = Context.get(Context.empty(), KnownSecrets);

it("hides what was opened, however it is written, and lets go of it once there is a newer one", () => {
  know("loft/harbour", [Redacted.make("tide&table+9"), "mira"]);
  expect(hide("mira was refused with tide&table+9 (tide%26table%2B9)")).toBe(
    `mira was refused with ${"*".repeat(12)} (${"*".repeat(16)})`,
  );
  know("loft/harbour", [Redacted.make("moon-and-sun")]);
  expect(hide("moon-and-sun, not tide&table+9")).toBe(`${"*".repeat(12)}, not tide&table+9`);
});

it.each([
  [
    "401 for https://harbour.example/boats?page=2&access_token=abc",
    "401 for https://harbour.example/boats?page=2&access_token=***",
  ],
  ['{"authorization":"Basic bWlyYTp4","accept":"*/*"}', '{"authorization":"Basic ***","accept":"*/*"}'],
  ["Authorization: Bearer abc.def", "Authorization: Bearer ***"],
  ["x-api-key: abc", "x-api-key: ***"],
  [`fatal: ghp_${"a".repeat(36)} is over`, "fatal: *** is over"],
  ["nobody at https://mira:shells@harbour.example/x", "nobody at ***harbour.example/x"],
  [
    "connect ECONNREFUSED 127.0.0.1:5432, for the key harbour",
    "connect ECONNREFUSED 127.0.0.1:5432, for the key harbour",
  ],
])("hides what a header or an address carries: %s", (said, told) => {
  expect(hide(said)).toBe(told);
});
