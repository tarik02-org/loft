import { oneHere, openApp } from "./app.ts";

import { expect, it } from "vite-plus/test";

// A thread that is begun inside of a project, and gets one of its own there: only a message is needed.

const app = await openApp(["Harbour"]);
const HARBOUR = "project of Harbour";

/** Where it will be, as its control says. */
const where = () => oneHere("[data-start] [aria-label^='New inside: '], [data-start] [aria-label^='In: ']");
const comesToSay = (says: string) => app.until(says, () => where()?.getAttribute("aria-label") === says);
const picker = () => document.querySelector("[aria-label='Find a project or name a new one']");
const begin = async () => {
  window.history.pushState(null, "", `/?project=${encodeURIComponent(HARBOUR)}`);
  await comesToSay("New inside: Harbour");
};
const started = async () => {
  const before = app.server.asked("threads.start").length;
  app.send();
  await app.until("the server to be asked", () => app.server.asked("threads.start").length > before);
  return app.server.asked("threads.start").at(-1)?.place;
};

it("asks for no name, says where the project will be, and has it called after the message", async () => {
  await app.open("Harbour");
  await begin();
  await app.until(
    "the caret in the message field",
    () => document.activeElement?.matches("main [contenteditable=true]") === true,
  );
  expect(picker()).toBeNull();
  expect(where()?.textContent).toBe("New inside Harbour");
  await app.write("Dredge the basin");

  // Who comes back to it finds the same.
  await app.open("Harbour");
  const row = "Dredge the basinDraft";
  await app.until("its row", () => app.besides(row) !== undefined);
  app.besides(row)?.click();
  await app.until("what was written", () => app.written() === "Dredge the basin");
  expect(where()?.getAttribute("aria-label")).toBe("New inside: Harbour");

  const place = await started();
  expect(place).toMatchObject({ parentId: HARBOUR });
  expect(place).not.toHaveProperty("name");
});

it("takes a name by hand all the same, and shows it", async () => {
  await app.open("Harbour");
  await begin();
  await app.press("New inside: Harbour");
  await app.fill("Find a project or name a new one", "Buoys");
  app.key("Enter", { on: picker() });
  await comesToSay("In: Harbour / Buoys, a new project");
  await app.write("Paint them red");
  expect(await started()).toMatchObject({ parentId: HARBOUR, name: "Buoys" });
});
