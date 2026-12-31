import { allHere, openApp } from "./app.ts";
import { agent, user } from "./conversations.ts";
import { coding } from "./runningPlugin.ts";

import { PluginId } from "@loft/domain/Plugin";
import { ZoneId } from "@loft/domain/Zone";
import { ChatRpcs } from "@loft/plugin-chat/ChatRpcs";
import { ContactId, HandleId } from "@loft/plugin-contacts/Contact";
import { ContactRpcs } from "@loft/plugin-contacts/ContactRpcs";
import { expect, it } from "vite-plus/test";

// Whom an agent mentions in what it says to a chat, in the thread that shows it.

const ID = ContactId.make("00000000-0000-4000-8000-000000000502");
const someone = (id: string, name: string) => ({ service: "telegram", place: "telegram.org", id, name });
const PEOPLE = new Map([
  ["502", someone("502", "Anna Kirk")],
  ["503", someone("503", "Robin")],
]);

const app = await openApp(["Tides"], (loft) => {
  loft.answer("plugins.watch", () => [
    [
      { ...coding, id: PluginId.make("chat"), name: "Chats" },
      { ...coding, id: PluginId.make("contacts"), name: "Contacts" },
    ],
  ]);
  loft.answerFor("chat", ChatRpcs, {
    list: () => [],
    asks: () => null,
    replies: () => ({ places: [], replies: [], silences: [], edited: [] }),
    mentioned: ({ id, place }) => {
      const who = place === "family" ? PEOPLE.get(id) : undefined;
      return { name: who?.name ?? "Gil", who: who ?? null };
    },
  });
  loft.answerFor("contacts", ContactRpcs, {
    list: () => [
      {
        id: ID,
        name: "Anna, my sister",
        note: "",
        isMe: false,
        isBot: false,
        isOnlySeen: false,
        handles: [
          {
            id: HandleId.make("00000000-0000-4000-8000-000000000001"),
            who: someone("502", "Anna Kirk"),
            serviceName: "Telegram",
            zoneIds: [ZoneId.make("zone")],
          },
        ],
      },
    ],
  });
});

it("shows them as other people in messages, and by the name alone where nobody was called", async () => {
  const said = '<mention id="502"/>, <mention id="503"/> and <mention id="7"/>: see `<mention id="502"/>`';
  app.say("Tides", "idle", [user("When?"), agent(`<reply to="family">${said}</reply>`)]);
  await app.open("Tides");
  await app.sees("Anna, my sister");
  await app.sees("Robin");
  const box = allHere("main section").find((one) => one.textContent.includes("Robin"));
  expect(box?.textContent).toContain('and Gil: see <mention id="502"/>');
  expect([...(box?.querySelectorAll("[data-loft-mention]") ?? [])].map((one) => one.textContent)).toEqual([
    expect.stringContaining("Anna, my sister"),
  ]);
});
