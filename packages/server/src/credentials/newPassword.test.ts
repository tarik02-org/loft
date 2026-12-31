import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { expect, it } from "@effect/vitest";

import { makePassword } from "./newPassword.ts";
import type { PasswordShape } from "./newPassword.ts";

const make = (shape: PasswordShape = {}) => Effect.map(makePassword(shape), Redacted.value);

it.live("makes passwords that sites take, each another one", () =>
  Effect.gen(function* () {
    const all = yield* Effect.all(
      Array.from({ length: 200 }, () => make()),
      { concurrency: "unbounded" },
    );
    expect(new Set(all).size).toBe(200);
    for (const one of all) {
      expect(one).toMatch(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[-_.+@%])[\w.+@%-]{20}$/);
    }
    expect(yield* make({ length: 12 })).toHaveLength(12);
  }),
);
