import { openApp, user } from "./app.ts";
import { coding } from "./runningPlugin.ts";
import { Refused } from "./standInServer.ts";

import { offerOf } from "@loft/client/commands/offers";
import { NotFound, Rejected } from "@loft/domain/error";
import { PluginId } from "@loft/domain/Plugin";
import { TitleRpcs } from "@loft/plugin-titles/TitleRpcs";
import { beforeAll, expect, it } from "vite-plus/test";

// What a plugin does with a thread, by the one that finds a new title.

const TITLES = PluginId.make("titles");
let app: Awaited<ReturnType<typeof openApp>>;
let answer: () => { readonly was: string; readonly is: string };
const page = () => document.body.textContent;
const asked = (tag: string) => app.server.heard().filter((one) => one.tag === tag);
const regenerate = () => offerOf("titles/regenerate", false)?.run();

beforeAll(async () => {
  app = await openApp(["tides"], (server) => {
    server.answer("plugins.watch", () => [[{ ...coding, id: TITLES, name: "Titles" }]]);
    server.answerFor("titles", TitleRpcs, {
      regenerate: () => answer(),
      retitle: () => {
        throw new Refused(new NotFound({ entity: "Thread", id: "tides" }));
      },
    });
  });
  app.say("tides", "idle", [user("When is high water?")]);
  await app.open("tides");
  await app.until("the command", () => offerOf("titles/regenerate", false) !== undefined);
}, 60_000);

it("says what came of it, and why something was not done", async () => {
  answer = () => ({ was: "tides", is: "tides" });
  regenerate();
  await app.until("the same title", () => page().includes("The title is still “tides”"));

  answer = () => {
    throw new Refused(new Rejected({ reason: { _tag: "Invalid" }, detail: "No model is there" }));
  };
  regenerate();
  await app.until("the reason", () => page().includes("Couldn't regenerate the title: No model is there"));
  expect(asked("titles/regenerate")).toHaveLength(2);
});

it("offers the way back, which says too why it failed", async () => {
  answer = () => ({ was: "tides", is: "High water" });
  regenerate();
  await app.until("the new title", () => page().includes("Renamed to “High water”"));
  // It is in the toast, over the page.
  [...document.querySelectorAll("button")].find(({ textContent }) => textContent === "Undo")?.click();
  await app.until("the way back", () => asked("titles/retitle").length === 1);
  expect(asked("titles/retitle")[0]?.payload).toMatchObject({ was: "High water", is: "tides" });
  await app.until("why not", () => page().includes("Couldn't restore the title"));
});
