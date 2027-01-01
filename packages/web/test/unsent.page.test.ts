import { PHONE, sizePage } from "./page.ts";
import { agent, openApp, user } from "./app.ts";
import { keptAs, leave, openAway, tellAll, threadsIn } from "./closed.ts";

import { Rejected } from "@loft/domain/error";
import { beforeAll, expect, it } from "vite-plus/test";

const NAMES = ["tides", "harbour"];
const LATER = "Goes once there is a connection";
const unsent = () => Object.keys(localStorage).filter((key) => key.startsWith("loft/unsent/"));

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  sizePage(PHONE);
  app = await openApp(NAMES, tellAll);
  for (const name of NAMES) {
    app.say(name, "idle", [user("When is high water?"), agent("At noon")]);
    await app.touch(name);
    await app.sees("At noon");
    await app.touch("Back");
  }
  leave();
  await keptAs("both threads on this device", (all) => threadsIn(all) === 2);
  app.server.isAway = true;
  app.server.lose();
});

it("sends what was written without a connection once there is one, also after the app was closed", async () => {
  await app.touch("tides");
  await app.sees("At noon");
  await app.write("Take the boat out");
  app.send();
  await app.sees(LATER);
  expect(app.written()).toBe("");
  leave();

  app = await openAway(NAMES);
  await app.touch("tides");
  await app.sees("Take the boat out");
  await app.sees(LATER);
  await app.write("And the dog");
  app.send();
  await app.until("both", () => app.count(LATER) === 2);
  expect(app.server.asked("threads.send")).toEqual([]);

  app.server.isAway = false;
  await app.misses(LATER);
  await app.until("nothing left to send", () => unsent().length === 0);
  // The page from before sends its own too: it is one all the same.
  const texts = new Map(app.server.asked("threads.send").map(({ newId, message }) => [newId, message.text]));
  expect([...texts.values()]).toEqual(["Take the boat out", "And the dog"]);
  expect([app.count("Take the boat out"), app.count("And the dog")]).toEqual([1, 1]);
});

it("gives back what the server refuses then", async () => {
  app.say("harbour", "idle", [user("Who is in?"), agent("Nobody yet")]);
  await app.touch("Back");
  await app.touch("harbour");
  await app.sees("Nobody yet");
  app.server.isAway = true;
  app.server.lose();
  await app.write("Is there room?");
  app.send();
  await app.sees(LATER);
  leave();

  app = await openAway(NAMES);
  app.server.refuse(
    "threads.send",
    new Rejected({ reason: { _tag: "Invalid" }, detail: "It is too late" }),
    () => true,
  );
  await app.touch("harbour");
  await app.sees(LATER);
  app.server.isAway = false;
  await app.until("it in the field again", () => app.written().includes("Is there room?"));
  await app.until("why", () => document.body.textContent.includes("Couldn't send your message: It is too late"));
  expect(app.count(LATER)).toBe(0);
  await app.until("nothing left to send", () => unsent().length === 0);
});
