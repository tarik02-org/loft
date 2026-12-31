import { expect, it } from "vite-plus/test";

import { hasNothingLeft, inWords, nothingLeft } from "./providerWords.ts";

it("says in words what a service says in JSON, and the rest as it is", () => {
  expect(inWords('400: {"message":"No such model","type":"invalid"}')).toBe("No such model");
  expect(inWords('{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}')).toBe("Overloaded");
  expect(inWords("Too many {steps}")).toBe("Too many {steps}");
  expect(inWords('500: {"code":7}')).toBe('500: {"code":7}');
});

it.each([
  [
    '400 {"error":{"message":"You\'re out of extra usage. Add more at claude.ai/settings/usage and keep going."}}',
    true,
  ],
  ["400 Your credit balance is too low to access the Anthropic API.", true],
  ['429: {"code":"insufficient_quota"}', true],
  ["400 The usage of this field is wrong", false],
  ["429 Too many requests", false],
])("knows an account that has nothing left by what the provider says: %s", (said, expected) => {
  expect(hasNothingLeft(said)).toBe(expected);
});

it("says that before the provider's own words", () => {
  expect(nothingLeft('400 {"error":{"message":"You\'re out of extra usage."}}')).toBe(
    "The account behind this provider has no usage left for this kind of request: You're out of extra usage.",
  );
});
