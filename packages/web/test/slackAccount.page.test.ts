import { agent, allHere, openApp, user } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { CredentialRef } from "@loft/domain/Credential";
import { PluginId } from "@loft/domain/Plugin";
import type { TurnedOff } from "@loft/domain/TurnedOff";
import { AccountId } from "@loft/plugin-slack/Account";
import type { Account } from "@loft/plugin-slack/Account";
import { SlackRpcs } from "@loft/plugin-slack/SlackRpcs";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

let account: Account = {
  id: AccountId.make("one"),
  name: "harbour",
  team: "Harbour",
  url: "https://harbour.slack.com/",
  person: "mira",
  credential: CredentialRef.make("loft/slack"),
  readsDirect: false,
};
let off: ReadonlyArray<TurnedOff> = [];
const app = await openApp(["Tidewatch"], (loft) => {
  loft.answer("turnedOff.list", () => off);
  loft.answer("turnedOff.set", ({ isOff, ...row }) => {
    off = isOff ? [...off, row] : off.filter((one) => one.row !== row.row);
  });
  loft.answer("plugins.watch", () => [[{ ...coding, id: PluginId.make("slack"), name: "Slack" }]]);
  loft.answerFor("slack", SlackRpcs, {
    workspaces: () => [],
    accounts: () => [account],
    statuses: () => [],
    channels: () => [{ host: "harbour.slack.com", id: "C0TIDE", name: "#tide-worker" }],
    changeAccount: ({ readsDirect }) => {
      account = { ...account, readsDirect };
    },
  });
});

const rowOf = (name: string) =>
  document.querySelector(`[aria-label="More for ${name}"]`)?.closest("[data-setting]")?.textContent ?? "";
const reads = () => document.querySelector<HTMLElement>("[role=dialog] [role=switch]");

it("shows whom Loft reads Slack as, and has the person say whether that is for direct chats too", async () => {
  window.history.pushState(null, "", "/connections?section=slack-account");
  await app.until("the account", () => rowOf("Harbour").includes("mira"));
  expect(rowOf("Harbour")).not.toContain("direct chats");

  await app.press("More for Harbour");
  await app.press("Turn off");
  await app.until("it to be off", () => rowOf("Harbour").includes("Turned off"));
  // By a page of its own: the plugin's is that of its bots.
  expect(off).toEqual([{ page: "slack-account", row: "one" }]);
  await app.press("More for Harbour");
  await app.press("Turn on");
  await app.until("it to be on", () => !rowOf("Harbour").includes("Turned off"));

  await app.press("Harbour");
  await app.until("the switch", () => reads()?.getAttribute("aria-checked") === "false");
  // It lies over the settings, which are a dialog too.
  expect(reads()?.closest("[role=dialog]")?.textContent).toContain("Agents may read direct chats");
  flushSync(() => {
    reads()?.click();
  });
  await app.until("the row to say so", () => rowOf("Harbour").includes("Reads direct chats"));
  // While a change is on its way, the switch shows what is wanted. After that it shows what is so.
  await new Promise((resolve) => {
    window.setTimeout(resolve, 50);
  });
  expect(reads()?.getAttribute("aria-checked")).toBe("true");
});

it("says of a link to Slack where it leads, and of a direct chat not with whom", async () => {
  const at = "https://harbour.slack.com/archives";
  const links = [`${at}/C0TIDE/p1789143307000100`, `${at}/C0TIDE`, `${at}/C0ELSE/p1789143307000100`, `${at}/D0ROBIN`];
  app.say("Tidewatch", "idle", [user("Where was it?"), agent(links.join("\n\n"))]);
  window.history.pushState(null, "", "/");
  await app.open("Tidewatch");
  await app.sees("Thread in #tide-worker");
  const shown = allHere('main a[href*="slack.com"]');
  expect(shown.map(({ textContent }) => textContent)).toEqual([
    "Thread in #tide-worker",
    "#tide-worker",
    "Thread in Slack",
    "Direct chat in Slack",
  ]);
});
