import { now } from "@loft/database/time";
import type { Limits } from "@loft/domain/Auth";
import { TokenId } from "@loft/domain/Auth";
import { PROGRAM } from "@loft/domain/Level";
import { MadeLevelId } from "@loft/domain/LevelId";
import type { LevelId } from "@loft/domain/LevelId";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { sendMessage } from "../../../src/actions/sendMessage.ts";
import { AgentRunner } from "../../../src/agent/AgentRunner.ts";
import type { Party } from "../../../src/history/Mark.ts";
import { Ceilings } from "../../../src/threads/Ceilings.ts";
import { ThreadEvents } from "../../../src/threads/ThreadEvents.ts";
import { Threads } from "../../../src/threads/Threads.ts";
import { settled } from "../loft/acting.ts";
import { lastPosition } from "../threads.ts";

export interface Access extends Party {
  readonly isLimited: boolean;
}

const decodeAdded = Schema.decodeUnknownEffect(Schema.Tuple([Schema.Struct({ id: TokenId })]));
let made = 0;
/** An access as the settings make one. Without limits it is a token from before there were any. */
export const accessWith = Effect.fnUntraced(function* (limits: Limits | null) {
  const time = yield* now;
  const name = `Watchtower ${(made += 1)}`;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO policies (id, name, lines, is_level)
    VALUES (${PROGRAMS}, 'Program', ${JSON.stringify(PROGRAM.lines)}::text::jsonb, true)
    ON CONFLICT DO NOTHING
  `;
  const added =
    limits === null
      ? yield* sql`INSERT INTO api_tokens (name, hash, created_at) VALUES (${name}, ${name}, ${time}) RETURNING id::text`
      : yield* sql`
          INSERT INTO limited_tokens (name, hash, limits, created_at)
          VALUES (${name}, ${name}, ${JSON.stringify(limits)}::text::jsonb, ${time}) RETURNING id::text
        `;
  const [{ id }] = yield* decodeAdded(added);
  return { id, name, isLimited: limits !== null } satisfies Access;
});
/** As those have it that had more than to read before there were levels: free on whole computers too. */
export const PROGRAMS = MadeLevelId.make("a5e70000-0000-4000-8000-000000000002");
export const reaching = (projects: ReadonlyArray<Pick<Thread.Thread, "projectId">>, level: LevelId = PROGRAMS) =>
  accessWith([{ level, reach: { _tag: "Projects", projectIds: projects.map(({ projectId }) => projectId) } }]);

/** As `Outside.tell`, but whatever the access may itself: a person may have narrowed it since. */
const toldBy = Effect.fnUntraced(function* (who: Party, id: Thread.ThreadId, text: string) {
  yield* (yield* Threads).tell(id, { by: { access: who }, text });
  yield* (yield* AgentRunner).wake(id);
  yield* (yield* ThreadEvents).publish({ _tag: "Wakes" });
});
/** Sends what a program writes, and waits for nothing. */
export const write = Effect.fnUntraced(function* ({ isLimited, ...who }: Access, id: Thread.ThreadId, text: string) {
  yield* isLimited ? toldBy(who, id, text) : sendMessage(id, { text, attachmentIds: [] }, { through: who });
});
/** The same, and answers with what the agent did then. */
export const tellAs = Effect.fnUntraced(function* (who: Access, id: Thread.ThreadId, text: string) {
  const position = yield* lastPosition(id);
  yield* write(who, id, text);
  return yield* settled(id, position);
});

/** The names of those who have a hand in what the agent of a thread does now; none if only the person has. */
export const programsOver = Effect.fnUntraced(function* (threadId: Thread.ThreadId) {
  return (yield* (yield* Ceilings).of({ threadId }))?.programs ?? [];
});
export const wake = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  yield* (yield* AgentRunner).wake(id);
});
