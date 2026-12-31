import { expect, it } from "@effect/vitest";
import * as Redacted from "effect/Redacted";

const login = (password: string) => ({ username: "mira", passwords: [Redacted.make(password)] });

it("tells hidden values from each other", () => {
  expect(login("tides")).toEqual(login("tides"));
  expect(login("tides")).not.toEqual(login("dawn"));
  expect(login("tides")).toMatchObject({ passwords: [Redacted.make("tides")] });
  expect(login("tides")).not.toMatchObject({ passwords: [Redacted.make("dawn")] });
});
