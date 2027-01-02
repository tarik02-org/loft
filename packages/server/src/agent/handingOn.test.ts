import type { Citation } from "@loft/domain/Citation";
import { expect, it } from "vite-plus/test";

import { shownWith } from "./handingOn.ts";

it("shows beside words that go along what the person had said of them", () => {
  const id = "ab-1/2/text/0-9";
  const step = { _tag: "Thread", id, title: "Harbour", at: 1 } as const;
  const line: Citation = {
    id,
    words: "Tide table sails on Friday",
    who: "agent",
    at: 1,
    thread: "Harbour",
    way: [
      { ...step, who: "agent" },
      { ...step, id: "ab-1/3/citations/0/words/0-9", who: "person", comment: "Tell it not to" },
    ],
  };
  expect(shownWith("Stay", { citations: [line], lines: [], attachments: [] })).toBe(
    "Stay\n\nForwarded: “Tide table sails on Friday”, and beside it: “Tell it not to”",
  );
});
