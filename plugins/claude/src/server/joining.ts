import type { SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { keptIn } from "./said.ts";

// A session is summed up beside itself: a copy of its lines gets the summary, and what the program writes for that then
// goes to the session. The program has a list there of lines that stay as they are behind the summary. All that was said
// since the copy is put into it, so that no line has to be changed. Whatever is not as expected here is no summary: then
// the program makes its own.

const BOUNDARY = "compact_boundary";
const Boundary = Schema.StructWithRest(
  Schema.Struct({
    subtype: Schema.Literal(BOUNDARY),
    uuid: Schema.String,
    compactMetadata: Schema.StructWithRest(
      Schema.Struct({
        preservedMessages: Schema.optionalKey(Schema.Struct({ uuids: Schema.Array(Schema.String) })),
        postTokens: Schema.optionalKey(Schema.Finite),
      }),
      [Schema.Record(Schema.String, Schema.Unknown)],
    ),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
const decodeBoundary = Schema.decodeUnknownOption(Boundary);
const Summary = Schema.Struct({
  type: Schema.Literal("user"),
  uuid: Schema.String,
  parentUuid: Schema.String,
  isCompactSummary: Schema.Literal(true),
});
const isSummary = Schema.is(Summary);

/** Lines that are said in the conversation, and not noted beside it. */
const isSaid = ({ type, uuid, isSidechain }: SessionStoreEntry): boolean =>
  uuid !== undefined && isSidechain !== true && (type === "user" || type === "assistant" || type === "attachment");

/**
 * How many of the lines a copy can have, so that it ends with a whole step: an answer that calls nothing, or all that
 * its calls came to. With a call that is open the program would say of it that it was broken off, and a message without
 * an answer it would answer. Nothing if there is no such step since the last summary: another one could not be put behind
 * that.
 */
export function wholeSteps(lines: ReadonlyArray<SessionStoreEntry>): number | undefined {
  const open = new Set<string>();
  let whole: number | undefined;
  for (const [index, line] of lines.entries()) {
    if (line["subtype"] === BOUNDARY) {
      whole = undefined;
    }
    const kept = line["isSidechain"] === true ? undefined : keptIn(line);
    if (kept?.type === "assistant") {
      const calls = kept.message.content.flatMap((block) => (block.type === "tool_use" ? [block.id] : []));
      calls.forEach((id) => open.add(id));
      if (open.size === 0 && (kept.message.stop_reason ?? "tool_use") !== "tool_use") {
        whole = index + 1;
      }
    } else if (kept?.type === "user") {
      const results = kept.message.content.flatMap((block) =>
        block.type === "tool_result" ? [block.tool_use_id] : [],
      );
      results.forEach((id) => open.delete(id));
      if (results.length === 0) {
        // The conversation went on without what was called before.
        open.clear();
      } else if (open.size === 0) {
        whole = index + 1;
      }
    }
  }
  return whole;
}

interface Joined {
  /** The boundary, and the summary behind it. */
  readonly lines: readonly [SessionStoreEntry, SessionStoreEntry & { readonly uuid: string }];
  /** How large the copy was after it, in tokens, if the program says so. */
  readonly size: number | undefined;
  /** Those that stay as they were, in their order. */
  readonly stays: ReadonlyArray<SessionStoreEntry>;
}

/**
 * The lines that the session gets for the summary of its copy. Nothing if they are not known well, or if the session was
 * summed up itself meanwhile.
 */
export function joinedLines({
  session,
  copied,
  written,
}: {
  /** All lines of the session, by now. */
  readonly session: ReadonlyArray<SessionStoreEntry>;
  /** How many of them the copy began with. */
  readonly copied: number;
  /** What was written in the copy after these, already under the session's name. */
  readonly written: ReadonlyArray<SessionStoreEntry>;
}): Joined | undefined {
  const since = session.slice(copied);
  const boundary = written.flatMap((line) => Option.toArray(decodeBoundary(line))).at(-1);
  const summary = written.find((line) => isSummary(line) && line.parentUuid === boundary?.uuid);
  const last = session.findLast(({ uuid }) => uuid !== undefined);
  if (
    boundary === undefined ||
    summary?.uuid === undefined ||
    last === undefined ||
    since.some((line) => line["subtype"] === boundary.subtype)
  ) {
    return undefined;
  }
  // The program may have added an answer to the copy that nobody gave, and the session does not have it.
  const names = new Set(boundary.compactMetadata.preservedMessages?.uuids);
  const stays = [
    ...session.slice(0, copied).filter(({ uuid }) => uuid !== undefined && names.has(uuid)),
    ...since.filter(isSaid),
  ];
  const uuids = stays.flatMap(({ uuid }) => uuid ?? []);
  const { preservedMessages: _messages, preservedSegment: _segment, ...about } = boundary.compactMetadata;
  const anchorUuid = summary.uuid;
  return {
    stays,
    size: about.postTokens,
    lines: [
      {
        ...boundary,
        type: "system",
        logicalParentUuid: last.uuid,
        compactMetadata: {
          ...about,
          ...(uuids.length === 0
            ? {}
            : {
                preservedSegment: { headUuid: uuids[0], anchorUuid, tailUuid: uuids.at(-1) },
                preservedMessages: { anchorUuid, uuids, allUuids: uuids },
              }),
        },
      },
      { ...summary, uuid: anchorUuid },
    ],
  };
}
