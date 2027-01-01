import { agent, openApp, user } from "./app.ts";
import { keptAs, leave, openAgain, tellAll, threadsIn } from "./closed.ts";

import { ProjectId } from "@loft/domain/Project";
import { threadOf } from "@loft/domain/testing/threads";
import { expect, it } from "vite-plus/test";

// The server lists the threads at hand. That one is not among them says nothing: it may be old, and was opened here.

it("keeps what this device has of a thread that is not listed, until the server does not know it", async () => {
  const names = ["tides", "charts", "buoys"];
  const first = await openApp(names, tellAll);
  first.say("tides", "idle", [user("When?"), agent("At noon")]);
  await first.open("tides");
  await first.sees("At noon");
  await first.open("charts");
  await keptAs("both threads", (all) => threadsIn(all) === 2);
  leave();
  first.server.isAway = true;
  first.server.lose();

  const charts = threadOf("charts", { projectId: ProjectId.make("project of charts"), title: "charts" });
  const app = await openAgain(names, (server) => {
    server.answer("threads.list", () => [charts]);
  });
  await app.open("charts");
  const asked = () => app.server.asked("threads.some").flatMap(({ threadIds }) => threadIds);
  await app.until("the question for the thread kept offline", () => asked().some((id) => id === "tides"));
  expect(asked()).not.toContain("buoys");
  await app.until("the row", () => app.besides("Settle tides") !== undefined);
  await keptAs("both threads", (all) => threadsIn(all) === 2);

  app.server.answer("threads.some", () => []);
  app.server.tell("changes.watch", [["threads"]]);
  await keptAs("one thread", (all) => threadsIn(all) === 1);
  expect(app.server.asked("threads.list").length).toBeGreaterThan(1);
});
