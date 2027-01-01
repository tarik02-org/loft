import { openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { NOTHING_KNOWN } from "@loft/domain/ConnectionStatus";
import type { Credential } from "@loft/domain/Credential";
import { CredentialRef, OWN_STORE } from "@loft/domain/Credential";
import { InstanceRef } from "@loft/domain/Equipment";
import { PluginId } from "@loft/domain/Plugin";
import { SecretId } from "@loft/domain/Secret";
import type { Zone } from "@loft/domain/Zone";
import { ZoneId } from "@loft/domain/Zone";
import { ALL_ZONES, NO_ZONE, onlyIn } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import { ApertureRpcs } from "@loft/plugin-aperture/ApertureRpcs";
import { ServerId } from "@loft/plugin-aperture/Browser";
import { ChatRpcs } from "@loft/plugin-chat/ChatRpcs";
import { ConnectionId } from "@loft/plugin-chat/contract/Chat";
import { BotId } from "@loft/plugin-telegram/Bot";
import { TelegramRpcs } from "@loft/plugin-telegram/TelegramRpcs";
import { beforeEach, expect, it } from "vite-plus/test";

const WORK: Zone = {
  id: ZoneId.make("00000000-0000-4000-8000-0000000000aa"),
  name: "Work",
  isUsual: true,
  settings: {},
};
const HOME: Zone = { ...WORK, id: ZoneId.make("00000000-0000-4000-8000-0000000000bb"), name: "Home", isUsual: false };
const BOTH = onlyIn(WORK.id, HOME.id);
const APERTURE = PluginId.make("aperture");
const REF = CredentialRef.make("loft/aperture");
const server = {
  id: ServerId.make("one"),
  name: "work",
  address: "https://aperture.example",
  credential: REF,
  account: "Loft bot",
  place: null,
};
const bot = {
  id: BotId.make("00000000-0000-4000-8000-0000000000cc"),
  accountId: "7",
  username: "loft_bot",
  name: "Loft",
  token: CredentialRef.make("loft/telegram"),
  keptDays: 90,
  hearsMentions: true,
  problem: null,
};

let zones: ReadonlyArray<Zone> = [];
let own: Zones = NO_ZONE;
let ofBot = WORK.id;
const credential = (): Credential => ({ ref: REF, kind: "secret", description: "Opens browsers", zones: own });
const user = { needsIt: true, holdsIt: true, problem: null };
const app = await openApp(["Tidewatch", "Moonrise", "Garden"], (loft) => {
  loft.answer("zones.list", () => zones);
  loft.answer("plugins.watch", () => [
    [
      { ...coding, id: APERTURE, name: "Aperture" },
      { ...coding, id: PluginId.make("chat"), name: "Chats" },
      { ...coding, id: PluginId.make("telegram"), name: "Telegram" },
    ],
  ]);
  loft.answer("credentials.list", () => ({ stores: [OWN_STORE], credentials: [credential()] }));
  loft.answer("credentials.update", (wanted) => {
    ({ zones: own } = wanted);
    return credential();
  });
  loft.answer("secrets.serverKey", () => ({
    path: "/data/secrets.key",
    file: "same",
    writtenAt: null,
    answersTls: false,
    pin: null,
    seals: [],
  }));
  loft.answer("secrets.list", () => ({
    stores: [OWN_STORE],
    secrets: [
      {
        ...credential(),
        id: SecretId.make(REF),
        name: REF,
        place: null,
        createdAt: null,
        expiresAt: null,
        isRenewed: false,
        users: [
          { ...user, kind: "Aperture", name: "work", place: { page: APERTURE, row: server.id } },
          { ...user, kind: "MCP server", name: "browsers", place: { page: "mcp", row: "browsers" } },
        ],
        uses: [],
        troubles: [],
      },
      {
        ...credential(),
        ref: bot.token,
        id: SecretId.make(bot.token),
        name: bot.token,
        place: null,
        createdAt: null,
        expiresAt: null,
        isRenewed: false,
        users: [
          { ...user, kind: "Telegram bot", name: "@loft_bot", place: { page: PluginId.make("telegram"), row: bot.id } },
        ],
        uses: [],
        troubles: [],
      },
    ],
  }));
  loft.answer("equipment.list", () => [
    {
      ref: InstanceRef.make("aperture/work"),
      kindName: "Aperture",
      about: "",
      zones: own,
      problem: null,
      usual: null,
      place: { page: APERTURE, row: server.id },
      canBeMain: false,
      canRename: false,
      isTemporary: false,
    },
  ]);
  loft.answerFor("aperture", ApertureRpcs, {
    servers: () => [server],
    browsers: () => [],
    statuses: () => [],
    unable: () => [],
    refusedSleep: () => [],
  });
  loft.answerFor("chat", ChatRpcs, {
    list: () => [
      {
        id: ConnectionId.make("telegram:7"),
        name: "@loft_bot",
        serviceName: "Telegram",
        zoneId: ofBot,
        status: NOTHING_KNOWN,
        owner: null,
        hasGroups: false,
        newGroups: [],
      },
    ],
  });
  loft.answerFor("telegram", TelegramRpcs, {
    bots: () => [{ ...bot, zoneId: ofBot }],
    save: (wanted) => {
      ofBot = wanted.zoneId;
      return { ...bot, zoneId: ofBot };
    },
  });
});
app.enter("Tidewatch", WORK.id);
app.enter("Moonrise", WORK.id);
app.enter("Garden", HOME.id);

beforeEach(async () => {
  zones = [WORK, HOME];
  own = BOTH;
  ofBot = WORK.id;
  window.history.pushState(null, "", "/");
  app.server.tell("changes.watch", [["zones", "credentials", "projects"]]);
  await app.until(
    "no settings or connections",
    () => document.querySelector("[role=dialog], [data-anchor=connections]") === null,
  );
});

/** The dialog in front, which lies over that of the settings. */
const dialog = () => [...document.querySelectorAll<HTMLElement>("[role=dialog]")].at(-1);
const says = (text: string) =>
  app.until(`“${text}” in the dialog`, () => dialog()?.textContent.includes(text) === true);
const inDialog = (name: string) =>
  [...(dialog()?.querySelectorAll<HTMLButtonElement>("button, [role=radio]") ?? [])].find(
    (one) => one.textContent === name,
  );
const press = async (name: string) => {
  await app.until(`${name} to press`, () => inDialog(name)?.matches(":disabled") === false);
  inDialog(name)?.click();
};
const openAccount = async () => {
  window.history.pushState(null, "", "/connections?section=browsers");
  await app.press("Loft bot on aperture.example");
};

it("takes an account out of a zone where the account is, and says first what is lost", async () => {
  await openAccount();
  await says("Threads in these zones can use it. This also applies to MCP server browsers.");
  expect(inDialog("Save")?.disabled).toBe(true);

  await press("Work");
  await says("2 projects of Work lose it. This also applies to MCP server browsers.");
  await press("Work");
  await press("Home");
  await says("1 project of Home loses it.");
  expect(own).toEqual(BOTH);

  await press("Save");
  await app.until("the change", () => own !== BOTH);
  expect(own).toEqual(onlyIn(WORK.id));
  // What there is now is what the next change begins with.
  await says("Threads in these zones can use it.");
  await app.until("nothing to save", () => inDialog("Save")?.disabled === true);
});

it("puts an account into all zones but for some, and finds again what was named before", async () => {
  await openAccount();
  await says("Only in");
  await press("All zones");
  await says("Except");
  await press("Home");
  await says("1 project of Home loses it.");
  // By mistake, and back.
  await press("Selected zones");
  await says("Only in");
  expect(inDialog("Save")?.disabled).toBe(true);
  await press("All zones");
  await press("Save");
  await app.until("the change", () => own !== BOTH);
  expect(own).toEqual({ _tag: "All", except: [HOME.id] });
});

it("says in the list which zones an account is in, in one of four ways", async () => {
  window.history.pushState(null, "", "/connections?section=browsers");
  const waysToSay: ReadonlyArray<readonly [Zones, string]> = [
    [BOTH, "Work, Home"],
    [ALL_ZONES, "All zones"],
    [{ _tag: "All", except: [HOME.id] }, "All except Home"],
    [NO_ZONE, "No zone"],
  ];
  for (const [zonesOfIt, words] of waysToSay) {
    own = zonesOfIt;
    app.server.tell("changes.watch", [["credentials"]]);
    await app.sees(`loft/aperture · ${words}`);
    expect(app.count("loft/aperture · ")).toBe(1);
  }
});

it("asks for no zones where there is only one", async () => {
  zones = [WORK];
  own = onlyIn(WORK.id);
  app.server.tell("changes.watch", [["zones", "credentials"]]);
  await openAccount();
  await app.until("the dialog of the account", () => dialog()?.textContent.includes("aperture.example") === true);
  expect(inDialog("Work")).toBeUndefined();
  expect(inDialog("Save")).toBeUndefined();
});

it("puts a chat into another zone, as it is in one only", async () => {
  window.history.pushState(null, "", "/connections");
  await app.sees("@loft_bot");
  await app.touch("@loft_bot");
  await app.sees("Threads started from this bot are in this zone.");
  expect(app.asksSomething()).toBe(false);
  await app.press("Home");
  await app.press("Save");
  await app.until("the change", () => ofBot === HOME.id);
  expect(ofBot).toBe(HOME.id);
});

it("opens the service from Keychain when a bot's local ID is not a Chat key", async () => {
  window.history.pushState(null, "", "/?settings=keychain");
  await app.press(bot.token);
  await app.touch("@loft_bot");
  await app.until("connections", () => window.location.pathname === "/connections");
  expect(Object.fromEntries(new URLSearchParams(window.location.search))).toEqual({ section: "chats" });
  await app.sees("@loft_bot");
});
