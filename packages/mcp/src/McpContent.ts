import type * as Schema from "effect/Schema";

/** As `Schema.JsonObject`, which cannot be spread: a value has its name too, and lint takes it for a class. */
export interface JsonObject {
  readonly [key: string]: Schema.Json;
}

/** What a server says of a tool's effects. Nothing checks it, so it may only make us more careful. */
export interface McpToolHints {
  readonly isReadOnly: boolean;
  /** `null` for one that does not say. */
  readonly isDestructive: boolean | null;
  readonly isIdempotent: boolean;
  readonly isOpenWorld: boolean;
}

export interface McpTool {
  /** Unique within its server only. It has no hidden characters, but may have any others; `toolSlug` makes it safe for a model. */
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: JsonObject;
  readonly outputSchema: JsonObject | null;
  readonly hints: McpToolHints;
}

export interface McpToolList {
  readonly tools: ReadonlyArray<McpTool>;
  /** Tools that are left out, as their names hide something or are taken by a tool before them. */
  readonly leftOut: ReadonlyArray<{ readonly name: string; readonly reason: "HiddenCharacters" | "NameTaken" }>;
}

export type McpContent =
  | { readonly _tag: "Text"; readonly text: string }
  | { readonly _tag: "Image"; readonly bytes: Uint8Array; readonly mimeType: string }
  | { readonly _tag: "Audio"; readonly bytes: Uint8Array; readonly mimeType: string }
  | ({ readonly _tag: "File" } & McpFile)
  /** A resource that can be read from the same server. */
  | { readonly _tag: "Link"; readonly uri: string; readonly name: string; readonly mimeType: string | null };

export interface McpFile {
  readonly uri: string;
  readonly mimeType: string | null;
  readonly data: string | Uint8Array;
}

export interface McpToolResult {
  readonly content: ReadonlyArray<McpContent>;
  /** What a tool with an output schema gives besides. It is not checked against that schema. */
  readonly structured: Schema.Json | null;
  /** The tool ran and failed; `content` says how, for the model. */
  readonly isError: boolean;
}
