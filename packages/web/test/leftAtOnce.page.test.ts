import { WIDE, sizePage } from "./page.ts";
import { agent, calls, openApp, user } from "./app.ts";
import { keptAs, leave, openAway, tellAll, threadsIn } from "./closed.ts";

import { expect, it } from "vite-plus/test";

const NAMES = ["tides"];

it("opens as it was left, also when it was left right after a press", async () => {
  sizePage(WIDE);
  const before = await openApp(NAMES, tellAll);
  before.say("tides", "idle", [user("Go"), calls("a", "tide", {}), agent("At noon")]);
  await before.open("tides");
  await before.sees("At noon");
  await before.until("the line of the turn", () => before.buttonsSaying("Worked for").length === 1);
  leave();
  await keptAs(
    "the thread on this device, and how it was looked at",
    (all) => threadsIn(all) === 1 && all.some((key) => key.startsWith("about/views")),
  );

  // The page is gone before the server has answered.
  before.server.withhold("views.save");
  before.buttonsSaying("Worked for").at(-1)?.click();
  leave();

  const app = await openAway(NAMES);
  await app.open("tides");
  await app.sees("At noon");
  await app.until("the line of the turn", () => app.buttonsSaying("Worked for").length === 1);
  expect(app.buttonsSaying("Worked for").at(-1)?.getAttribute("aria-expanded")).toBe("true");
});
