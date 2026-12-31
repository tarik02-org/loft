import { PHONE, sizePage } from "./page.ts";
import { openApp } from "./app.ts";
import { restsAtOnce } from "./restsAtOnce.ts";

import { CallId } from "@loft/domain/CallId";
import { ProjectId } from "@loft/domain/Project";
import type { Outcome } from "@loft/domain/ProjectOutcome";
import { stays } from "@loft/domain/testing/waiting";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { beforeAll, expect, it } from "vite-plus/test";

let outcomes: ReadonlyArray<Outcome> = [];
let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  restsAtOnce();
  sizePage(PHONE);
  app = await openApp(["tides", "charts"], (server) => {
    server.answer("projects.outcomes", () => outcomes);
  });
});

const NAMES = ["tides", "charts"];
const rows = () =>
  [...document.querySelectorAll("section a")].flatMap(
    ({ textContent }) => NAMES.find((name) => textContent.startsWith(name)) ?? [],
  );
const says = (words: string) => document.querySelector("section")?.textContent.includes(words) === true;

it("moves no row of a list that somebody reads, and has all in its place as they come back", async () => {
  await app.until("both", () => rows().length === 2);
  const [first = "", second = ""] = rows();
  const read = app.server.asked("projects.outcomes").length;
  outcomes = [
    { _tag: "Done", projectId: ProjectId.make(`project of ${first}`), at: Date.now(), because: "#12 merged" },
  ];
  app.server.tell("changes.watch", [["machines"]]);
  await app.until("the lists to be read again", () => app.server.asked("projects.outcomes").length > read);
  const isStill = () => rows().join() === [first, second].join() && !says("#12 merged");
  expect(await Effect.runPromise(Effect.sync(isStill).pipe(stays((one) => one)))).toBe(true);
  await app.touch(second);
  await app.until("the thread in its place", () => rows().length === 0);
  window.history.back();
  await app.until("the list again", () => rows().length === 2);
  await app.until("what becomes of it", () => says("#12 merged · settles in"));
  expect(rows()).toEqual([second, first]);
});

it("settles the project from the sheet of a subagent, which does not settle itself", async () => {
  app.know("helper", { parent: { threadId: ThreadId.make("tides"), callId: CallId.make("call") } });
  window.history.pushState(null, "", "/threads/helper");
  await app.touch("helper");
  await app.touch("Settle");
  await app.until("its project", () => app.server.asked("projects.update").length > 0);
  expect(app.server.asked("projects.update")).toEqual([{ projectId: "project of tides", settled: true }]);
});
