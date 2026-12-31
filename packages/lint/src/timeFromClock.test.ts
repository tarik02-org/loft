import { holds } from "./testing/holds.ts";
import { timeFromClock } from "./timeFromClock.ts";

const STORE = "packages/server/src/threads/ThreadStoreLive.ts";

holds("time-from-clock", timeFromClock, {
  taken: [
    [STORE, "sql`UPDATE threads SET updated_at = ${at}`;"],
    [STORE, "sql`SELECT known(), now_playing FROM threads`;"],
    [STORE, "const left = until - Date.now();"],
  ],
  refused: [
    ["packages/server/test/threads.test.ts", "sql`UPDATE threads SET updated_at = now()`;"],
    [STORE, "sql`UPDATE threads SET updated_at = now()`;"],
    [STORE, "sql`UPDATE threads SET updated_at = ${at} WHERE closed_at < NOW( )`;"],
    [STORE, "sql`SELECT clock_timestamp() + ${wait}`;"],
    [STORE, "sql`SELECT CURRENT_DATE`;"],
    ["packages/server/src/database/migrations/0090_A.ts", "sql`CREATE TABLE a (at timestamptz DEFAULT now())`;"],
    ["plugins/chat/src/server/a.ts", "sql`SELECT current_timestamp`;"],
  ],
});
