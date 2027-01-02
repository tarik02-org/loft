import { createServer } from "node:http";
import { isMainThread } from "node:worker_threads";

import * as Clock from "effect/Clock";
import * as Context from "effect/Context";

// Loaded into the server before all else (`--import`), so that all that is said to have taken a while took as long in
// each run: the time stands still there until it is told another. Only Effect's own clock is changed, and not `Date`: the
// database keeps the real time by that, in which a server holds its threads for as long as it says that it is there.
// Were that time moved too, half a minute of the story would take its threads from it. Timers run as ever.

/** When it begins, and where it is told, is in the address that this is imported by. */
const said = new URL(import.meta.url).searchParams;
let now = Number(said.get("now"));
Object.assign(Context.get(Context.empty(), Clock.Clock), {
  currentTimeMillisUnsafe: () => now,
  currentTimeNanosUnsafe: () => BigInt(now) * 1_000_000n,
});

if (isMainThread) {
  createServer((request, response) => {
    now = Number(request.url?.slice(1));
    response.end();
  })
    .listen(Number(said.get("port")), "127.0.0.1")
    .unref();
}
