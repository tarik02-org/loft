import type { SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";
import type { LateResult } from "@loft/engine/Engine";
import * as Base64 from "effect/encoding/Base64";

import { keptIn } from "./said.ts";
import type { Row } from "./SessionRows.ts";

/** What each line says of where it comes from, which a line of Loft has from the call it answers. */
const ORIGIN = ["isSidechain", "userType", "entrypoint", "cwd", "sessionId", "version", "gitBranch"] as const;

/**
 * The lines that the SDK would have kept if these calls had ended while its program ran. Nothing if they are not just
 * those that the session waits for: a line about anything else would make a conversation that no model takes.
 */
export const lateEntries = (
  rows: ReadonlyArray<Row>,
  results: ReadonlyArray<LateResult>,
  uuids: ReadonlyArray<string>,
  timestamp: string,
): ReadonlyArray<SessionStoreEntry> | undefined => {
  let open = new Map<string, SessionStoreEntry>();
  for (const { entry } of rows) {
    const kept = keptIn(entry);
    if (kept?.type === "assistant") {
      for (const block of kept.message.content) {
        if (block.type === "tool_use") {
          open.set(block.id, entry);
        }
      }
    } else if (kept?.type === "user") {
      const answered = kept.message.content.flatMap((block) =>
        block.type === "tool_result" ? [block.tool_use_id] : [],
      );
      answered.forEach((callId) => open.delete(callId));
      if (answered.length === 0) {
        // The conversation went on without what was called before.
        open = new Map();
      }
    }
  }
  if (open.size === 0 || open.size !== results.length || results.some(({ callId }) => !open.has(callId))) {
    return undefined;
  }
  return results.flatMap(({ callId, output: { text, images = [] }, isError }, index) => {
    const asking = open.get(callId);
    const uuid = uuids[index];
    if (asking?.uuid === undefined || uuid === undefined) {
      return [];
    }
    return [
      {
        ...Object.fromEntries(ORIGIN.flatMap((name) => (name in asking ? [[name, asking[name]]] : []))),
        type: "user",
        uuid,
        timestamp,
        parentUuid: asking.uuid,
        sourceToolAssistantUUID: asking.uuid,
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: callId,
              ...(isError ? { is_error: true } : {}),
              content: [
                { type: "text", text: text === "" ? "(no output)" : text },
                ...images.map(({ mimeType, bytes }) => ({
                  type: "image",
                  source: { type: "base64", media_type: mimeType, data: Base64.encode(bytes) },
                })),
              ],
            },
          ],
        },
      },
    ];
  });
};
