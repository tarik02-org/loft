import { MODEL } from "./conversations.ts";
import { openApp, user } from "./app.ts";
import { coding } from "./runningPlugin.ts";
import { Refused } from "./standInServer.ts";

import { offerOf } from "@loft/client/commands/offers";
import { EngineId } from "@loft/domain/Engine";
import { Rejected } from "@loft/domain/error";
import { PluginId } from "@loft/domain/Plugin";
import { AutomationRpcs } from "@loft/plugin-automation/AutomationRpcs";
import { MemoryRpcs } from "@loft/plugin-memory/MemoryRpcs";
import { beforeAll, expect, it } from "vite-plus/test";

// Commands of plugins at the beginning of a message, each for the thread whose message it is.

const [MEMORY, AUTOMATION] = [PluginId.make("memory"), PluginId.make("automation")];
const TIDE = EngineId.make("tide");
let app: Awaited<ReturnType<typeof openApp>>;
const say = async (text: string) => {
  await app.write(text);
  app.send();
};
const heard = (tag: string) => app.server.heard().filter((one) => one.tag === tag);

beforeAll(async () => {
  app = await openApp(["tides", "harbour"], (server) => {
    server.answer("plugins.watch", () => [
      [
        { ...coding, id: MEMORY, name: "Memory" },
        { ...coding, id: AUTOMATION, name: "Automations" },
      ],
    ]);
    server.answer("providers.models", () => [MODEL, { ...MODEL, engine: TIDE }]);
    server.answer("profiles.engines", () => [
      { id: MODEL.engine, name: "Demo", options: {} },
      { id: TIDE, name: "Tide Agent", options: {} },
    ]);
    server.answerFor("memory", MemoryRpcs, {
      ofThread: () => [],
      list: () => [],
      apply: () => {
        throw new Refused(new Rejected({ reason: { _tag: "NameTaken" }, detail: "There is one of that name" }));
      },
    });
    server.answerFor("automation", AutomationRpcs, { list: () => [] });
  });
  app.say("tides", "idle", [user("When is high water?")]);
  await app.open("tides");
  await app.until("what plugins can do", () => offerOf("memory/remember", false) !== undefined);
}, 60_000);

it("keeps what is written behind it for the project, and has it in the field again if that failed", async () => {
  await say("/remember The pier is closed in winter");
  await app.until("the memory", () => heard("memory/apply").length === 1);
  expect(heard("memory/apply")[0]?.payload).toMatchObject({
    changes: [
      {
        _tag: "Create",
        name: "the-pier-is-closed-in",
        description: "The pier is closed in winter",
        body: "The pier is closed in winter",
        type: "feedback",
        scope: { _tag: "Project" },
      },
    ],
  });
  await app.until("the words", () => app.written() === "/remember The pier is closed in winter");
});

it("asks the agent to schedule what only it understands", async () => {
  await app.open("harbour");
  await app.until("the other thread", () => app.written() === "");
  await say("/schedule every day at nine, look at the lamp");
  await app.until("the message", () => app.server.asked("threads.send").length === 1);
  expect(app.server.asked("threads.send")[0]).toMatchObject({
    threadId: "harbour",
    message: { text: "Schedule this: every day at nine, look at the lamp" },
  });
});

it("hands the conversation over to the agent that is named", async () => {
  await app.open("harbour");
  app.say("harbour", "idle", [user("Who is in?")]);
  await app.until("somebody else", () => offerOf("thread.handOver", false) !== undefined);
  await say("/handover tide agent");
  await app.until("the choice", () => app.server.asked("threads.update").length === 1);
  expect(app.server.asked("threads.update")[0]).toMatchObject({ threadId: "harbour", model: MODEL.id, engine: TIDE });
});
