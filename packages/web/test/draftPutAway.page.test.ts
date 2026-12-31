import { PHONE, sizePage } from "./page.ts";
import { agent, openApp, user } from "./app.ts";
import { tellAll } from "./closed.ts";

import { beforeAll, expect, it } from "vite-plus/test";

// What becomes of a draft once its project is put away and there is no connection. Not beside tests that open the app
// anew: a page from before goes on, has the same storage, and saves its own drafts.

/** As many as stay made on a phone: `docks.ts`. */
const OTHERS = ["tides", "charts", "buoys"];
const NAMES = ["harbour", "quay", ...OTHERS];

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  sizePage(PHONE);
  app = await openApp(NAMES, tellAll);
  for (const name of NAMES) {
    app.say(name, "idle", [user("When is high water?"), agent(`Noon, at the ${name}`)]);
  }
});

const draftSaved = (text: string) =>
  app.until("the draft on the server", () =>
    app.server.asked("views.save").some(({ values }) => values.some(({ value }) => value?.includes(text) === true)),
  );
/** Opens so many others that this one is not kept, and loses the connection. */
const putAway = async (name: string) => {
  for (const other of OTHERS) {
    await app.open(other);
  }
  expect(document.body.textContent).not.toContain(`Noon, at the ${name}`);
  app.server.isAway = true;
  app.server.lose();
};

it("has the draft of a project that was put away, also without a connection", async () => {
  await app.open("harbour");
  await app.write("Paint the bow");
  await draftSaved("Paint the bow");
  await putAway("harbour");
  await app.open("harbour");
  await app.until("the draft", () => app.written().includes("Paint the bow"));
  expect(document.body.textContent).not.toContain("Another draft exists");
  app.server.isAway = false;
  await app.until("the connection", () => app.server.connections.size > 0);
});

it("has it too where the connection goes before the server has said that it is saved", async () => {
  await app.open("quay");
  app.server.withhold("views.save");
  await app.write("Mend the nets");
  await draftSaved("Mend the nets");
  await putAway("quay");
  await app.open("quay");
  await app.until("the draft", () => app.written().includes("Mend the nets"));
  expect(document.body.textContent).not.toContain("Another draft exists");
});
