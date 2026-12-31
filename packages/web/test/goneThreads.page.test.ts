import { agent, openApp, user } from "./app.ts";
import { keptAs, tellAll, threadsIn } from "./closed.ts";

import { ProjectId } from "@loft/domain/Project";
import { threadOf } from "@loft/domain/testing/threads";
import { expect, it } from "vite-plus/test";

// The server lists the threads at hand. That one is not among them says nothing: it may be old, and was opened here.

it("keeps what this device has of a thread that is not listed, until the server does not know it", async () => {
  const app = await openApp(["tides", "charts"], tellAll);
  app.say("tides", "idle", [user("When?"), agent("At noon")]);
  await app.open("tides");
  await app.sees("At noon");
  await app.open("charts");
  await keptAs("both threads", (all) => threadsIn(all) === 2);
  const asked = () => app.server.asked("threads.some").length;

  const charts = threadOf("charts", { projectId: ProjectId.make("project of charts"), title: "charts" });
  app.server.answer("threads.list", () => [charts]);
  const before = asked();
  app.server.tell("changes.watch", [["threads"]]);
  await app.until("the question for the other one", () => asked() > before);
  await app.until("the row", () => app.besides("Settle tides") !== undefined);
  await keptAs("both threads", (all) => threadsIn(all) === 2);

  app.server.answer("threads.some", () => []);
  app.server.tell("changes.watch", [["threads"]]);
  await keptAs("one thread", (all) => threadsIn(all) === 1);
  expect(app.server.asked("threads.list").length).toBeGreaterThan(1);
});
