import { PHONE, sizePage } from "./page.ts";
import { agent, openApp, user } from "./app.ts";
import { allKept, keptAs, leave, openAway, tellAll, threadsIn } from "./closed.ts";

import { expect, it } from "vite-plus/test";

const NAMES = ["tides", "harbour"];
const AWAY = "Loft's server isn't responding";
const says = (text: string) => document.body.textContent.includes(text);

it("opens with what was last read where there is no server, and goes on once there is", async () => {
  sizePage(PHONE);
  const before = await openApp(NAMES, tellAll);
  before.say("tides", "idle", [user("When is high water?"), agent("At noon")]);
  await before.touch("tides");
  await before.sees("At noon");
  // What is half written is no part of it, as something secret may have been pasted there.
  await before.write("The key is swordfish");
  await before.until("the draft on the server", () =>
    before.server.asked("views.save").some(({ values }) => JSON.stringify(values).includes("swordfish")),
  );
  leave();
  await keptAs("the thread on this device", (all) => threadsIn(all) === 1);
  expect(await allKept()).not.toContain("swordfish");
  before.server.isAway = true;
  before.server.lose();

  const app = await openAway(NAMES);
  await app.touch("tides");
  await app.sees("At noon");
  await app.until("a word of the server", () => says(AWAY));

  // What is written now is there too when the app was closed once more.
  await app.write("And tomorrow?");
  leave();
  const again = await openAway(NAMES);
  await again.touch("tides");
  await again.until("what was written", () => again.written().includes("And tomorrow?"));

  await again.touch("Back");
  await again.touch("harbour");
  await again.sees("This thread can't be shown while offline");

  again.say("harbour", "idle", [user("Who is in?"), agent("Nobody")]);
  again.say("tides", "idle", [user("When is high water?"), agent("At noon"), user("Sure?"), agent("At one")]);
  again.server.isAway = false;
  await again.sees("Nobody");
  await again.until("no word of the server", () => !says(AWAY));
  await again.touch("Back");
  await again.touch("tides");
  await again.sees("At one");
  expect(again.count("At noon")).toBe(1);

  // Whoever is signed out leaves nothing of it.
  again.server.isSignedOut = true;
  again.server.lose();
  await again.until("the way in", () => says("Sign in to Loft"));
  await keptAs("nothing on this device", (all) => all.length === 0);
});

it("says that the server is away to who is not known on this device, and comes by itself once it is there", async () => {
  localStorage.clear();
  const app = await openAway(NAMES);
  await app.until("a word of the server", () => says(AWAY));
  expect(says("tides")).toBe(false);
  app.server.isAway = false;
  await app.until("the app", () => says("tides"));
  expect(says(AWAY)).toBe(false);
});
