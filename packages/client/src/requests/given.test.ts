import { expect, it } from "vite-plus/test";

import { givenIn, saidInJson } from "#/requests/given.ts";

const of = (detail: string) => givenIn({ kind: "tool.call", detail });

it("reads what a tool is called with", () => {
  const given = { title: "Lights", body: "One\nTwo", labels: ["a"], more: { draft: true, after: null } };
  expect(of(JSON.stringify(given, null, 2))).toEqual(given);
});

it("leaves alone what rows would not say as it is", () => {
  expect(of('{\n  "body": "The beginn… [34 more characters]')).toBeUndefined();
  // Of two with one name only the last would be there, and a long number would be rounded.
  expect(of('{\n  "to": "mira",\n  "to": "ada"\n}')).toBeUndefined();
  expect(of('{\n  "id": 12345678901234567890\n}')).toBeUndefined();
  expect(of("Because the lights are out")).toBeUndefined();
  expect(givenIn({ kind: "command.run", detail: '{\n  "a": 1\n}' })).toBeUndefined();
});

it("tells a text from a number, a yes and nothing", () => {
  expect(["7", "-1.5e3", "true", "null", "", "7 lights", "truly"].map(saidInJson)).toEqual([
    '"7"',
    '"-1.5e3"',
    '"true"',
    '"null"',
    '""',
    "7 lights",
    "truly",
  ]);
});
