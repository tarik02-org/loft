// @module-tag database
import { CallId } from "@loft/domain/CallId";
import { McpServerName } from "@loft/domain/McpServer";
import type { McpToolResult } from "@loft/mcp/McpContent";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { WorkspaceFiles } from "../src/files/WorkspaceFiles.ts";
import { toolOutputOf } from "../src/mcp/result.ts";
import { thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";

const DRAWING = new TextEncoder().encode("<svg/>");
const PICTURE = Uint8Array.from([137, 80, 78, 71]);

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("shows a model only the images that it can see, and keeps the others for it", () =>
    Effect.gen(function* () {
      const content: McpToolResult["content"] = [
        { _tag: "Image", mimeType: "image/svg+xml", bytes: DRAWING },
        { _tag: "Image", mimeType: "image/png", bytes: PICTURE },
      ];
      const { projectId } = yield* thread([]);
      const called = {
        projectId,
        server: McpServerName.make("draws"),
        tool: "draw",
        hasSchema: false,
        callId: CallId.make("call-1"),
        inScript: false,
      };
      const output = yield* toolOutputOf({ content, structured: null, isError: false }, called);
      const [, path = ""] = /svg\+xml, [^\n]* in (\S+) at `workspace`\]/.exec(output.text) ?? [];
      const kept = yield* (yield* WorkspaceFiles).read(projectId, path);
      expect(output.images).toEqual([{ mimeType: "image/png", bytes: PICTURE }]);
      expect(new TextDecoder().decode(kept)).toBe("<svg/>");
    }),
  );

  it.effect("leaves out what a server says a second time, and nothing else", () =>
    Effect.gen(function* () {
      const items = { items: [42] };
      const { projectId } = yield* thread([]);
      const said = (text: string, structured: McpToolResult["structured"]) =>
        Effect.map(
          toolOutputOf(
            { content: [{ _tag: "Text", text }], structured, isError: false },
            {
              projectId,
              server: McpServerName.make("lists"),
              tool: "list",
              hasSchema: false,
              callId: CallId.make("call-2"),
              inScript: false,
            },
          ),
          (output) => output.text,
        );
      const texts = yield* Effect.all([
        said("1", items),
        said('{ "items": [ 42 ] }', items),
        // Some servers put what they answer into an object of its own.
        said("[42]", { result: [42] }),
      ]);
      expect(texts).toEqual(['1\n\n{"items":[42]}', '{ "items": [ 42 ] }', "[42]"]);
    }),
  );

  it.effect("gives a script the value that a server has promised, without what hides in it, and else its text", () =>
    Effect.gen(function* () {
      const { projectId } = yield* thread([]);
      const valueOf = (hasSchema: boolean, structured: McpToolResult["structured"]) =>
        Effect.map(
          toolOutputOf(
            { content: [{ _tag: "Text", text: "said" }], structured, isError: false },
            {
              projectId,
              server: McpServerName.make("lists"),
              tool: "list",
              hasSchema,
              callId: CallId.make("call-3"),
              inScript: true,
            },
          ),
          ({ value }) => value,
        );
      const seen = {
        promised: yield* valueOf(true, { items: ["on\u{202e}e"] }),
        broken: yield* valueOf(true, null),
        unpromised: yield* valueOf(false, { items: ["one"] }),
      };
      expect(seen).toEqual({ promised: { items: ["one"] }, broken: undefined, unpromised: undefined });
    }),
  );
});
