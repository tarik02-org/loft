import type { CallToolResult, ContentBlock, EmbeddedResource, Tool } from "@modelcontextprotocol/client";
import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";

import type { McpContent, McpFile, McpTool, McpToolList, McpToolResult } from "./McpContent.ts";
import { McpProtocolBroken } from "./McpError.ts";
import { Carried, asJson, asJsonObject } from "./sdk.ts";
import { cleanLine, cleanText, isPlain } from "./untrusted.ts";

const bytesOf = (base64: string): Uint8Array =>
  Result.getOrThrowWith(
    Base64.decode(base64),
    () => new Carried({ error: new McpProtocolBroken({ reason: "Invalid", detail: "data is not base64" }) }),
  );

const toolOf = (tool: Tool): McpTool => ({
  name: tool.name,
  title: cleanLine(tool.title ?? tool.annotations?.title ?? tool.name),
  description: cleanText(tool.description ?? ""),
  inputSchema: asJsonObject(tool.inputSchema),
  outputSchema: tool.outputSchema === undefined ? null : asJsonObject(tool.outputSchema),
  // What the specification says to assume of a tool that does not say, but for whether it takes something away.
  hints: {
    isReadOnly: tool.annotations?.readOnlyHint ?? false,
    isDestructive: tool.annotations?.destructiveHint ?? null,
    isIdempotent: tool.annotations?.idempotentHint ?? false,
    isOpenWorld: tool.annotations?.openWorldHint ?? true,
  },
});

export const toolListOf = (tools: ReadonlyArray<Tool>): McpToolList => {
  const named = new Map<string, Tool>();
  const leftOut: Array<McpToolList["leftOut"][number]> = [];
  for (const tool of tools) {
    if (!isPlain(tool.name)) {
      leftOut.push({ name: cleanLine(tool.name), reason: "HiddenCharacters" });
    } else if (named.has(tool.name)) {
      leftOut.push({ name: tool.name, reason: "NameTaken" });
    } else {
      named.set(tool.name, tool);
    }
  }
  return { tools: [...named.values()].map(toolOf), leftOut };
};

const fileOf = (contents: EmbeddedResource["resource"]): McpFile => ({
  uri: contents.uri,
  mimeType: contents.mimeType ?? null,
  data: "text" in contents ? contents.text : bytesOf(contents.blob),
});

const contentOf = (block: ContentBlock): McpContent => {
  switch (block.type) {
    case "text":
      return { _tag: "Text", text: block.text };
    case "image":
      return { _tag: "Image", bytes: bytesOf(block.data), mimeType: block.mimeType };
    case "audio":
      return { _tag: "Audio", bytes: bytesOf(block.data), mimeType: block.mimeType };
    case "resource":
      return { _tag: "File", ...fileOf(block.resource) };
    case "resource_link":
      return {
        _tag: "Link",
        uri: block.uri,
        name: cleanLine(block.title ?? block.name),
        mimeType: block.mimeType ?? null,
      };
  }
};

export const toolResultOf = (result: CallToolResult): McpToolResult => ({
  content: result.content.map(contentOf),
  structured: result.structuredContent === undefined ? null : asJson(result.structuredContent),
  isError: result.isError === true,
});
