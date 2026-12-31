import { openApp } from "./app.ts";

import { expect, it } from "vite-plus/test";

it("opens and can be used while the server says nothing of drafts", async () => {
  const app = await openApp(["Tidewatch"], (server) => {
    server.withhold("drafts.watch");
  });
  await app.open("Tidewatch");
  await app.pressNew();
  await app.write("Begun without them");
  await app.until("its row", () => app.besides("Begun without themDraft") !== undefined);
  await app.until("that it is saved", () => app.server.asked("drafts.save").length > 0);
  expect(app.server.asked("drafts.save").at(-1)?.values).toMatchObject([{ kind: "thread", isOthers: false }]);
});
