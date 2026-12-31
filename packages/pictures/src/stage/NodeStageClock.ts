import { createServer } from "node:http";
import { isMainThread } from "node:worker_threads";

import { install } from "@sinonjs/fake-timers";

// Loaded into the server before all else (`--import`), so that all that is said to have taken a while took as long in
// each run: the time stands still there until it is told another. `Date` is faked and not Effect's `Clock`, as the
// database takes its `now()` from it too, and Effect's own clock follows it. Timers run as ever.
// It goes once no query asks the database for the time any more: then a `Clock` alone will do.

/** When it begins, and where it is told, is in the address that this is imported by. */
const said = new URL(import.meta.url).searchParams;
const clock = install({ now: Number(said.get("now")), toFake: ["Date"] });

if (isMainThread) {
  createServer((request, response) => {
    clock.setSystemTime(Number(request.url?.slice(1)));
    response.end();
  })
    .listen(Number(said.get("port")), "127.0.0.1")
    .unref();
}
