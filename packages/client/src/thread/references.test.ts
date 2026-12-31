import type { Reference } from "@loft/domain/Reference";
import { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { fragmentIn, linkTo, mentionOf, placeIn } from "#/thread/references.ts";

const place = {
  threadId: ThreadId.make("0a1b-2c"),
  position: 42,
  path: "/toolCalls/0/arguments/a b&c",
  start: 12,
  end: 40,
};
const reference: Reference = { ...place, words: " use the\nsecond  one ", who: "person", at: 0 };

it("writes a link to a place and knows it again, on any address of the server", () => {
  const link = linkTo(place, "https://loft.example");
  expect(link).toBe("https://loft.example/threads/0a1b-2c?at=42/toolCalls/0/arguments/a%20b%26c/12-40");
  expect(fragmentIn(` ${link}\n`)).toEqual(place);
  expect(fragmentIn(linkTo(place, "http://localhost:4400"))).toEqual(place);
  expect(placeIn("0a1b-2c", new URL(link).searchParams.get("at") ?? "")).toEqual(place);
});

it("takes other texts for what they are", () => {
  for (const text of [
    "https://loft.example/threads/0a1b-2c",
    "https://loft.example/threads/0a1b-2c?at=42",
    "https://loft.example/threads/0a1b-2c?at=%E0%A4%A",
    `see ${linkTo(place, "https://loft.example")}`,
  ]) {
    expect(fragmentIn(text)).toBeUndefined();
  }
});

it("speaks of a place with its words, in one line of a length that can be read", () => {
  expect(mentionOf(reference)).toMatchObject({ kind: "message", label: "use the second one" });
  expect(mentionOf({ ...reference, words: "слово 👍 ".repeat(50) }).label).toMatch(/^слово.*…$/);
  expect(mentionOf({ ...reference, words: "слово 👍 ".repeat(50) }).label.length).toBeLessThanOrEqual(80);
  expect(mentionOf({ ...reference, words: "" }).label).toBe("Message");
});

it("names no secret in what a message says of a place", () => {
  const words = `the token is ghp_${"a1B2".repeat(9)}`;
  expect(mentionOf({ ...reference, words }).label).toBe("Message");
});
