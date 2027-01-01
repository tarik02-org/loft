import { expect, it } from "vite-plus/test";

import { KEYS, READ_WITH } from "#/connection/keys.ts";

/** Kinds that no topic of the server reads again. A new one here needs another way to become right again. */
const UNTOLD = [
  "auth",
  "content",
  "context-part",
  "context-piece",
  "event-sources",
  "file",
  "file-links",
  "file-stat",
  "find",
  "folder",
  "found-files",
  "handover-ways",
  "host-key",
  "known-folders",
  "layout",
  "licenses",
  "looked-in-folder",
  "mcp-found",
  "mcp-status",
  "named-file",
  "passkeys",
  "plugin-data",
  "project-commands",
  "provider-health",
  "public-key",
  "push-here",
  "push-key",
  "reference",
  "repository-folders",
  "repository-refs",
  "search",
  "server-key",
  "sessions",
  "skills-there",
  "thread-outline",
  "thread-versions",
  "tokens",
  "turn-diff",
  "unreachable",
];

const words = Object.values(KEYS).map(([word]) => word);

it("has a word of its own for each kind, or one would be taken for another", () => {
  expect(new Set(words).size).toBe(words.length);
});

it("reads each kind again when the server says so, but for those that are known", () => {
  const told = new Set<string>(Object.values(READ_WITH).flatMap((keys) => keys.map(([word]) => word)));
  expect(words.filter((word) => !told.has(word)).toSorted()).toEqual(UNTOLD);
});
