import { agent, openApp, user } from "./app.ts";
import { keptAs, leave, openAgain, openAway, tellAll, threadsIn } from "./closed.ts";
import type { StandInServer } from "./standInServer.ts";

import { renderMention } from "@loft/domain/Mention";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { threadOf } from "@loft/domain/testing/threads";
import { expect, it } from "vite-plus/test";

// The server lists the threads at hand. Of the others it says only which projects have some, and everything that names
// one leads to it all the same.

const NAMES = ["tides", "charts", "buoys", "locks"];
const DAY = 86_400_000;

/** Nothing has happened in any but the first for long. */
const isOld = (server: StandInServer) => {
  tellAll(server);
  const [at, ...others] = NAMES.map((name) => ({ name, projectId: ProjectId.make(`project of ${name}`) }));
  server.answer("threads.list", () =>
    at === undefined ? [] : [threadOf(at.name, { projectId: at.projectId, title: at.name, updatedAt: Date.now() })],
  );
  server.answer("threads.older", () =>
    others.map(({ name, projectId }) => ({
      projectId,
      count: 1,
      lastAt: Date.now() - 40 * DAY,
      leadsTo: ThreadId.make(name),
      namesake: ThreadId.make(name),
    })),
  );
};
const rowTo = (name: string) => document.querySelector<HTMLElement>(`nav a[href="/threads/${name}"]`);

it("goes to one by its address, as from a notification, and says of one that is gone that it is", async () => {
  const app = await openApp(NAMES, isOld);
  app.say("locks", "idle", [user("Which lock?"), agent("The upper one")]);
  await app.open("locks");
  await app.sees("The upper one");
  window.history.pushState(null, "", "/threads/nobody");
  await app.until("a word that it is gone", () => document.body.textContent.includes("This thread doesn't exist"));
  expect(app.server.asked("threads.some").length).toBeGreaterThan(0);
});

it("leads to a thread that nobody has looked at for long, wherever it is named, and has it without a connection too", async () => {
  const app = await openAgain(NAMES, isOld);
  app.say("tides", "idle", [
    user(`Go on from ${renderMention({ kind: "thread", id: "buoys", label: "the old one" })}`),
    agent("I did"),
  ]);
  app.say("charts", "idle", [user("Which chart?"), agent("The blue one")]);
  app.say("buoys", "idle", [user("How many?"), agent("Seven buoys")]);

  await app.open("tides");
  await app.sees("I did");
  await app.until("the rows of old projects", () => rowTo("charts") !== null && rowTo("buoys") !== null);
  // It was mentioned in a message.
  const [mention] = await app
    .until("the mention", () => app.buttonsSaying("the old one").length > 0)
    .then(() => app.buttonsSaying("the old one"));
  mention?.click();
  await app.comesTo("buoys");
  await app.sees("Seven buoys");

  // By its row, as in the sidebar.
  rowTo("charts")?.click();
  await app.comesTo("charts");
  await app.sees("The blue one");

  leave();
  await keptAs("the threads on this device", (all) => threadsIn(all) === 4);
  app.server.isAway = true;
  app.server.lose();
  const away = await openAway(NAMES);
  await away.open("charts");
  await away.sees("The blue one");
  expect(rowTo("buoys")).not.toBeNull();

  // Nobody can say of one that this device does not know whether it is there.
  window.history.pushState(null, "", "/threads/nobody");
  await away.until("why it is not shown", () =>
    document.body.textContent.includes("This thread can't be shown while offline"),
  );
});
