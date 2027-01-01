import { openApp } from "./app.ts";
import { editableZones, preset, setPresets } from "./settingsServer.ts";
import { Refused } from "./standInServer.ts";

import { ChannelId } from "@loft/domain/Notification";
import type { Channel } from "@loft/domain/Notification";
import { Rejected } from "@loft/domain/error";
import { PluginId } from "@loft/domain/Plugin";
import { beforeAll, expect, it } from "vite-plus/test";

// Ways to a person beside browsers, in Settings, Notifications.

const channel = (id: string, more: Partial<Channel> = {}): Channel => ({
  id: ChannelId.make(id),
  of: PluginId.make(id),
  title: id,
  isReady: true,
  tells: null,
  toldAt: null,
  ...more,
});
/** What the first of them tells now. */
let tellsNow: Channel["tells"] = null;
/** Why a test is not sent. */
let trouble: string | undefined;
const zones = editableZones();
let app: Awaited<ReturnType<typeof openApp>>;

beforeAll(async () => {
  app = await openApp(["garden"], (server) => {
    zones.answer(server);
    server.answer("notifications.devices", () => []);
    server.answer("notifications.key", () => "key");
    server.answer("notifications.channels", () => [
      channel("ntfy", { tells: tellsNow }),
      channel("slack", { title: "Slack", tells: "all" }),
      channel("mail", { title: "Mail", tells: "asks" }),
      channel("telegram", { title: "Telegram", isReady: false }),
    ]);
    server.answer("notifications.setChannel", ({ tells }) => {
      tellsNow = tells;
    });
    server.answer("notifications.tryChannel", () => {
      if (trouble !== undefined) {
        throw new Refused(new Rejected({ reason: { _tag: "Unavailable" }, detail: trouble }));
      }
    });
  });
  await app.open("garden");
  window.history.pushState(null, "", "/threads/garden?settings=notifications");
  await app.until("the channels", () => chooser("ntfy") !== null);
});
const chooser = (name: string) =>
  document.querySelector<HTMLElement>(`[role=dialog] [role=combobox][aria-label="${name}"]`);

const option = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("[role=option]")].find(({ textContent }) => textContent === name);

it("is off at first, and is told as much as the person wants", async () => {
  expect(chooser("ntfy")?.textContent).toContain("Off");
  chooser("ntfy")?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
  chooser("ntfy")?.click();
  await app.until("what it may tell", () => option("Only when an agent needs you") !== undefined);
  option("Only when an agent needs you")?.click();
  await app.until("it to be on", () => app.server.asked("notifications.setChannel").length === 1);
  expect(app.server.asked("notifications.setChannel")).toEqual([{ id: "ntfy", tells: "asks" }]);
  await app.until(
    "what it tells",
    () => chooser("ntfy")?.textContent.includes("Only when an agent needs you") === true,
  );
});

it("says that a test was sent, or why not", async () => {
  await app.press("Test ntfy");
  await app.until("that it was sent", () => document.body.textContent.includes("Sent to ntfy"));
  trouble = "The ntfy server isn't responding";
  await app.press("Test ntfy");
  await app.until("the reason", () => document.body.textContent.includes("The ntfy server isn't responding"));
  expect(app.server.asked("notifications.tryChannel")).toEqual([{ id: "ntfy" }, { id: "ntfy" }]);
});

const setUp = () => document.querySelector<HTMLElement>('[aria-label="Set up Telegram"]');

it("leads to the page of a plugin that has to be set up first", async () => {
  await app.until("the way to set it up", () => setUp() !== null);
  expect(chooser("Telegram")).toBeNull();
  setUp()?.click();
  await app.until("its page", () => window.location.search.includes("settings=plugin.telegram"));
});

const choice = () => chooser("Active channels");

it("selects several or no channels in a zone, then inherits them again", async () => {
  window.history.pushState(null, "", "/?settings=notifications&place=work");
  await app.until("the default", () => choice()?.textContent === "All channels");
  await app.press("Active channels");
  await app.until("the options", () => option("Slack") !== undefined);
  option("Slack")?.click();
  await app.until("one channel", () => zones.get("work").settings.notificationChannels?.length === 1);
  option("Mail")?.click();
  await app.until("two channels", () => zones.get("work").settings.notificationChannels?.length === 2);
  expect(zones.get("work").settings.notificationChannels).toEqual(["slack", "mail"]);

  option("No channels")?.click();
  await app.until("nothing selected", () => zones.get("work").settings.notificationChannels?.length === 0);
  expect(choice()?.textContent).toBe("No channels");

  await app.press("Reset Active channels");
  await app.until("the reset", () => zones.get("work").settings.notificationChannels === undefined);

  setPresets(app.server, [preset({ notificationChannels: [ChannelId.make("slack")] })]);
  await app.until("the enforced choice", () => choice()?.textContent === "Slack");
  expect(choice()?.closest("fieldset[disabled]")).toBeTruthy();
});
