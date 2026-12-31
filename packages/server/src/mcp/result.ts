import type { CallId } from "@loft/domain/CallId";
import { isImage } from "@loft/domain/Attachment";
import * as Tool from "@loft/engine/Tool";
import type { McpServerName } from "@loft/domain/McpServer";
import type * as Project from "@loft/domain/Project";
import { HOME, MAX_FILE_SIZE } from "@loft/domain/WorkspaceFile";
import type { McpContent, McpFile, McpToolResult } from "@loft/mcp/McpContent";
import { cleanLine, plainJson, plainText } from "@loft/mcp/untrusted";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { extensionOf } from "@loft/domain/mimeType";
import { keep, plainName, sizeOf } from "../files/keeping.ts";
import type { WorkspaceFiles } from "../files/WorkspaceFiles.ts";

/** What a model is shown of an answer at most. The rest is in a file, where it costs nothing until it is needed. */
const MAX_SHOWN = 16_000;
/** How much of a longer one, to see what it is. */
const BEGINNING = 4000;

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

/** Whether a text is an answer once more, or that of a server that puts it into an object of its own around the text. */
const repeats = (text: string, structured: Schema.Json): boolean => {
  const said = Option.getOrUndefined(decodeJson(text));
  const inside = typeof structured === "object" && structured !== null ? Object.values(structured) : [];
  return (
    said !== undefined && [structured, ...(inside.length === 1 ? inside : [])].some((one) => Equal.equals(one, said))
  );
};

const isJson = (text: string): boolean => Option.isSome(decodeJson(text));

const bytesOf = ({ data }: McpFile): Uint8Array => (typeof data === "string" ? new TextEncoder().encode(data) : data);

interface McpCalled {
  readonly projectId: Project.ProjectId;
  readonly server: McpServerName;
  readonly tool: string;
  /** Whether the server says what it answers with, so that a script counts on a value. */
  readonly hasSchema: boolean;
  readonly callId: CallId;
  readonly inScript: boolean;
}

/** A part of an answer that is kept as a file, with what is said of it. */
interface Kept {
  readonly label: string;
  /** What its name ends with. */
  readonly ending: string;
  readonly bytes: Uint8Array;
}

const keptOf = (part: McpContent): Kept | undefined =>
  Match.valueTags(part, {
    Text: () => undefined,
    Link: () => undefined,
    Image: ({ mimeType, bytes }) => ({ label: cleanLine(mimeType), ending: extensionOf(mimeType), bytes }),
    Audio: ({ mimeType, bytes }) => ({ label: cleanLine(mimeType), ending: extensionOf(mimeType), bytes }),
    File: (file) => {
      const name = plainName(file.uri.replace(/[?#].*$/, "").replace(/^.*\//, ""));
      return {
        label: cleanLine(file.mimeType === null ? file.uri : `${file.uri}, ${file.mimeType}`),
        ending: name === "" ? "" : `-${name}`,
        bytes: bytesOf(file),
      };
    },
  });

/** What a part says in words, besides where it is kept. */
const wordsOf = (part: McpContent): ReadonlyArray<string> =>
  Match.valueTags(part, {
    Text: ({ text }) => [plainText(text)],
    Link: ({ name, uri }) => [`[Link to ${name}: ${cleanLine(uri)}]`],
    Image: () => [],
    Audio: () => [],
    File: ({ data }) => (typeof data === "string" && data.length <= BEGINNING ? [plainText(data)] : []),
  });

/** Makes an answer of a server into what an agent gets: text, images, and the paths of what is kept as files. */
export const toolOutputOf = Effect.fn("toolOutputOf")(function* (
  { content, structured }: McpToolResult,
  { projectId, server, tool, hasSchema, callId, inScript }: McpCalled,
): Effect.fn.Return<Tool.ToolOutput, never, WorkspaceFiles> {
  // The same when the call runs again, so that it writes over what it wrote.
  const base = `${HOME}/mcp/${server}/${plainName(tool)}-${plainName(callId.replaceAll("/", "-")).slice(-16)}`;
  const parts = yield* Effect.forEach(
    content,
    Effect.fnUntraced(function* (part, index) {
      const kept = keptOf(part);
      if (kept === undefined) {
        return wordsOf(part);
      }
      const { label, ending, bytes } = kept;
      const place = yield* keep(projectId, `${base}-${index + 1}${ending}`, bytes);
      return [`[${label}, ${sizeOf(bytes)}, ${place}]`, ...wordsOf(part)];
    }),
  );
  // Servers should repeat it as text, and many only sum it up there.
  const isRepeated =
    structured !== null && content.some((part) => part._tag === "Text" && repeats(part.text, structured));
  const text = [
    ...parts.flat(),
    ...(structured === null || isRepeated ? [] : [plainText(encodeJson(structured))]),
  ].join("\n\n");
  // Others are only in files: a provider refuses all of a conversation that has such an image in it.
  const images = content.flatMap((part) =>
    part._tag === "Image" && isImage(part) ? [{ mimeType: part.mimeType, bytes: part.bytes }] : [],
  );
  if (text.length <= (inScript ? Tool.LONGEST_FOR_SCRIPT : MAX_SHOWN)) {
    return {
      text: text === "" ? "(nothing)" : text,
      ...(hasSchema && structured !== null ? { value: plainJson(structured) } : {}),
      images,
    };
  }
  const whole = new TextEncoder().encode(text);
  const kept = whole.subarray(0, MAX_FILE_SIZE);
  const isAll = kept.length === whole.length;
  const path = `${base}${isAll && isJson(text) ? ".json" : ".txt"}`;
  const place = yield* keep(projectId, path, kept);
  const note = `[Only the beginning of ${sizeOf(whole)} is shown. ${isAll ? "All of it" : `The first ${sizeOf(kept)}`} is ${place}. Search there instead of reading it whole]`;
  return { text: `${Excerpt.clip(text, BEGINNING)}\n\n${note}`, images };
});
