import { allHere, calls, oneHere, openApp, user } from "./app.ts";

import type { Agent } from "@loft/domain/Agent";
import { AgentId } from "@loft/domain/AgentId";
import { CallId } from "@loft/domain/CallId";
import { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { PHONE, sizePage, WIDE } from "./page.ts";

const REVIEWER: Agent = {
  id: AgentId.make("reviewer"),
  name: "Reviewer",
  description: "Reads charts and says what is wrong",
  uses: ["thread", "subagent"],
  settings: { level: "read" },
};
let agents: ReadonlyArray<Agent> = [];

const app = await openApp(["Tides", "Harbour", "Buoys"], (server) => {
  server.answer("agents.list", () => agents);
  server.answer("agents.create", ({ newId: _newId, ...made }) => {
    const one = { ...made, id: REVIEWER.id };
    agents = [one];
    return one;
  });
});

const levels = () => allHere("[role=menuitemradio]").map(({ textContent }) => textContent);
const pickers = () => allHere('main [aria-label^="Agent: "]');
const rows = () => allHere("[role=option]");
const pick = async (name: string) => {
  await app.until(`the row ${name}`, () => rows().some(({ textContent }) => textContent.startsWith(name)));
  rows()
    .find(({ textContent }) => textContent.startsWith(name))
    ?.click();
};

it("looks as without agents until there is one, which is made by a name alone or with limits", async () => {
  await app.open("Tides");
  await app.button("Model: Echo, permission level Standard");
  expect(pickers()).toHaveLength(0);

  window.history.pushState(null, "", "/?settings=agents");
  await app.sees("No agents yet.");
  await app.press("Add to Agents");
  await app.fill("Name", REVIEWER.name);
  await app.fill("Reads changes and says what is wrong", "Reads charts and says what is wrong");
  await app.press("Permission level, at most");
  await pick("Read only");
  await app.press("Save");
  await app.sees("At most Read only");
  await app.sees("For threads and subagents");
  expect(app.server.asked("agents.create").at(-1)).toMatchObject({
    name: REVIEWER.name,
    description: REVIEWER.description,
    uses: ["thread", "subagent"],
    settings: { level: "read" },
  });
});

it("is chosen beside the model of a thread, which then offers no level that goes further", async () => {
  await app.open("Tides");
  await app.press("Agent: none");
  await pick("Reviewer");
  await app.until("the change", () => app.server.asked("threads.update").at(-1)?.agentId === REVIEWER.id);
  app.know("Tides", { agent: { id: REVIEWER.id, name: REVIEWER.name, level: "read" } });
  await app.press("Model: Echo, permission level Read only");
  await app.press("Permissions: Read only");
  await app.until("its levels", () => levels().length > 0);
  expect(levels()).toHaveLength(1);
  expect(oneHere("[role=menu]")?.textContent).toContain("Reviewer goes no further than Read only");
  app.key("Escape");
  app.key("Escape");

  await app.press("Agent: Reviewer");
  await pick("No agent");
  await app.until("nobody", () => app.server.asked("threads.update").at(-1)?.agentId === null);
});

it("goes along with a new thread, found and chosen with the keys", async () => {
  await app.open("Harbour");
  await app.pressNew();
  await app.write("Look over the chart");
  const shows = (name: string) => () => pickers()[0]?.getAttribute("aria-label") === `Agent: ${name}`;
  await app.until("the choice", shows("none"));
  pickers()[0]?.click();
  await app.fill("Search agents", "charts");
  app.key("Enter");
  await app.until("who was found", shows("Reviewer"));
  expect(oneHere('main [aria-label^="Model: "]')?.getAttribute("aria-label")).toContain("Read only");
  app.send();
  await app.until("the start", () => app.server.asked("threads.start").length === 1);
  expect(app.server.asked("threads.start")[0]).toMatchObject({ agentId: REVIEWER.id });
});

it("leaves nothing open above the settings that it leads to, also on a phone", async () => {
  const dialogs = () => allHere("[role=dialog]");
  const areSettingsAlone = () =>
    app.until(
      "the settings, and nothing else above the page",
      () => dialogs().length === 1 && dialogs()[0]?.textContent.includes("For threads and subagents") === true,
    );
  await app.open("Harbour");
  await app.press("Agent: none");
  await app.touch("Manage agents");
  await areSettingsAlone();

  sizePage(PHONE);
  await app.open("Harbour");
  await app.press("Attach");
  await app.press("Agent: none");
  await app.touch("Manage agents");
  await areSettingsAlone();
  sizePage(WIDE);
});

it("names who does the work of a subagent, by the name that it had then", async () => {
  app.know("check", {
    title: "Check the chart",
    state: "idle",
    parent: { threadId: ThreadId.make("Buoys"), callId: CallId.make("sub") },
    agent: { id: REVIEWER.id, name: "Chart reader", level: "read" },
  });
  app.say("Buoys", "idle", [user("Have the chart checked"), calls("sub", "delegate", { title: "Check the chart" })]);
  await app.open("Buoys");
  await app.sees("Chart reader");
  await app.press("Open Check the chart");
  expect(await app.button("Agent: Chart reader")).toHaveProperty("disabled", true);
});
