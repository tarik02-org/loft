import { CallId } from "@loft/domain/CallId";
import type { ToolCall } from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { reconstructed } from "./reconstructed.ts";

const write = (content: string): ToolCall => ({ name: "write", callId: CallId.make("made"), arguments: { content } });
const edit = (...edits: Array<[string, string]>): ToolCall => ({
  name: "edit",
  callId: CallId.make("changed"),
  arguments: { edits: edits.map(([oldText, newText]) => ({ oldText, newText })) },
});

it("uses only the last write and applies each batch of edits to the same original text", () => {
  const changes = reconstructed([
    write("draft"),
    write("high and low"),
    edit(["high", "low"], ["low", "high"]),
    edit(["and", "then"]),
  ]);
  expect(changes).toEqual([{ before: "", after: "low then high" }]);
});

it("does not assume the file still contains a written text if an edit no longer matches", () => {
  expect(reconstructed([write("draft"), edit(["a different version", "final"])])).toEqual([
    { before: "", after: "draft" },
    { before: "a different version", after: "final" },
  ]);
});
